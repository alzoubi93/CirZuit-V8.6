import type { SchematicDoc, SchematicNode } from "./schematic";
import type { PcbDoc, PcbFootprint, PcbFootprintPad } from "./pcb";
import { SYMBOLS, transformedPins } from "./symbols";
import { getImportedKiCadParsedSymbol, resolveKicadUnit } from "./kicadSymbol";
import { buildNetIndex } from "./netlist";
import { buildPhysicalComponentGroups, buildPinPadLinks, deriveFootprintAssignment } from "./componentLink";
import { footprintBBox } from "./pcbSync";

export type DesignIssueSeverity = "error" | "warning" | "info";
export type DesignIssueDomain = "ERC" | "DRC";

export interface DesignIssue {
  id: string;
  domain: DesignIssueDomain;
  severity: DesignIssueSeverity;
  code: string;
  message: string;
  componentId?: string;
  reference?: string;
  netId?: number;
  footprintId?: string;
  location?: { x: number; y: number };
}

export interface DesignCheckResult {
  erc: DesignIssue[];
  drc: DesignIssue[];
  errors: DesignIssue[];
  warnings: DesignIssue[];
  passed: boolean;
  checkedAt: number;
}

function issue(domain: DesignIssueDomain, severity: DesignIssueSeverity, code: string, message: string, extra: Partial<DesignIssue> = {}): DesignIssue {
  return { id: `${domain}-${code}-${Math.random().toString(36).slice(2, 9)}`, domain, severity, code, message, ...extra };
}

function getElectricalPins(node: SchematicNode): { number: string; electrical: string; x: number; y: number; index: number }[] {
  const parsed = getImportedKiCadParsedSymbol(node.symbol);
  if (parsed) {
    const resolved = node.unit && node.unit > 0
      ? resolveKicadUnit(parsed, node.unit, parsed.selectedBodyStyle || 1)
      : { pins: parsed.pins };
    return resolved.pins.map((p, index) => ({ number: p.number || String(index + 1), electrical: String(p.electrical || "passive").toLowerCase(), x: node.x + p.at.x, y: node.y + p.at.y, index }));
  }
  const sym = SYMBOLS[node.symbol];
  if (!sym) return [];
  return transformedPins(sym, node.rotation, node.size ?? 1).map((p, index) => ({ number: String(sym.pins[index]?.number ?? sym.pins[index]?.name ?? index + 1), electrical: "passive", x: node.x + p.x, y: node.y + p.y, index }));
}

function normalizedPowerName(name: string) {
  return name.trim().toLowerCase().replace(/[^a-z0-9_+#-]/g, "");
}

/** Electrical Rule Check: logical Schematic connectivity and pin-drive consistency. */
export function runERC(schematic: SchematicDoc): DesignIssue[] {
  const issues: DesignIssue[] = [];
  const idx = buildNetIndex(schematic);
  const pinsByNet = new Map<number, { node: SchematicNode; pin: ReturnType<typeof getElectricalPins>[number] }[]>();

  for (const node of schematic.nodes) {
    const pins = getElectricalPins(node);
    for (const pin of pins) {
      const netId = idx.pinNet.get(`${node.id}:${pin.index}`);
      if (netId === undefined) {
        if (pin.electrical !== "nc" && !pin.number.toLowerCase().includes("nc")) {
          issues.push(issue("ERC", "warning", "ERC-001", `${node.reference ?? node.id}.${pin.number} is not connected to a schematic net.`, { componentId: node.id, reference: node.reference, location: { x: pin.x, y: pin.y } }));
        }
        continue;
      }
      const arr = pinsByNet.get(netId) ?? [];
      arr.push({ node, pin });
      pinsByNet.set(netId, arr);
    }
  }

  for (const net of idx.nets) {
    const members = pinsByNet.get(net.id) ?? [];
    const outputs = members.filter(m => ["output", "open_collector", "open_emitter", "tristate"].includes(m.pin.electrical));
    const powerInputs = members.filter(m => m.pin.electrical === "power_in");
    if (outputs.length > 1) {
      issues.push(issue("ERC", "error", "ERC-002", `${net.name} has multiple output drivers: ${outputs.map(o => `${o.node.reference ?? o.node.id}.${o.pin.number}`).join(", ")}.`, { netId: net.id }));
    }
    if (powerInputs.length && outputs.length === 0) {
      const namedPower = normalizedPowerName(net.name);
      const isPowerRail = /^(vcc|vdd|vss|gnd|ground|3v3|5v|12v|vin|vbat|avcc|dvcc)$/.test(namedPower);
      issues.push(issue("ERC", isPowerRail ? "info" : "warning", "ERC-003", `${net.name} contains power-input pins but no output/power-driver pin was detected.`, { netId: net.id }));
    }
    if (members.length === 1 && !net.labels.length) {
      issues.push(issue("ERC", "warning", "ERC-004", `${net.name} has only one connected pin.`, { netId: net.id, componentId: members[0].node.id, reference: members[0].node.reference }));
    }
    if (net.labels.length > 1) {
      const names = Array.from(new Set(net.labels));
      if (names.length > 1) issues.push(issue("ERC", "warning", "ERC-005", `Net ${net.name} has conflicting labels: ${names.join(", ")}.`, { netId: net.id }));
    }
  }

  for (const label of schematic.netLabels ?? []) {
    const netId = idx.labelNet.get(label.id);
    if (netId === undefined) {
      issues.push(issue("ERC", "warning", "ERC-006", `Net label "${label.text}" is not attached to a wire or pin.`, { location: { x: label.x, y: label.y } }));
    }
  }

  // Multi-unit physical identity checks.
  for (const group of buildPhysicalComponentGroups(schematic.nodes)) {
    if (group.units.length <= 1) continue;
    const assignments = new Set(group.units.map(n => deriveFootprintAssignment(n)?.identifier).filter(Boolean));
    if (assignments.size > 1) {
      issues.push(issue("ERC", "error", "ERC-007", `Multi-unit component ${group.owner.reference ?? group.owner.id} has conflicting Footprint assignments.` , { componentId: group.owner.id, reference: group.owner.reference }));
    }
    const units = group.units.map(n => n.unit).filter((u): u is number => Number.isFinite(u));
    if (new Set(units).size !== units.length) {
      issues.push(issue("ERC", "error", "ERC-008", `Multi-unit component ${group.owner.reference ?? group.owner.id} contains duplicate unit numbers.`, { componentId: group.owner.id, reference: group.owner.reference }));
    }
  }

  return issues;
}

function padAbsPosition(fp: PcbFootprint, pad: PcbFootprintPad) {
  const r = (fp.rotation * Math.PI) / 180;
  return { x: fp.x + pad.x * Math.cos(r) - pad.y * Math.sin(r), y: fp.y + pad.x * Math.sin(r) + pad.y * Math.cos(r) };
}

/** PCB Design Rule Check: structural, connectivity and basic geometry validation. */
export function runDRC(schematic: SchematicDoc, pcb?: PcbDoc): DesignIssue[] {
  const issues: DesignIssue[] = [];
  if (!pcb) return [issue("DRC", "error", "DRC-000", "PCB document is missing.")];
  const netIndex = buildNetIndex(schematic);
  const owners = new Set(buildPhysicalComponentGroups(schematic.nodes).map(g => g.owner.id));

  const seenRefs = new Set<string>();
  for (const fp of pcb.footprints ?? []) {
    if (fp.reference && seenRefs.has(fp.reference)) {
      issues.push(issue("DRC", "error", "DRC-001", `Duplicate PCB reference ${fp.reference}.`, { footprintId: fp.id, reference: fp.reference, location: { x: fp.x, y: fp.y } }));
    }
    if (fp.reference) seenRefs.add(fp.reference);
    if (!owners.has(fp.id) && !fp.id.startsWith("custom-fp-") && !fp.id.startsWith("kicad-fp-")) {
      issues.push(issue("DRC", "warning", "DRC-002", `PCB footprint ${fp.reference ?? fp.id} is not linked to a schematic physical component.`, { footprintId: fp.id }));
    }
    const numbers = new Set<string>();
    for (const pad of fp.pads) {
      const number = String(pad.number ?? pad.name ?? "").trim().toLowerCase();
      if (number && numbers.has(number)) issues.push(issue("DRC", "error", "DRC-003", `Footprint ${fp.reference ?? fp.id} contains duplicate pad ${pad.number ?? pad.name}.`, { footprintId: fp.id }));
      if (number) numbers.add(number);
      if (!(pad.width > 0) || !(pad.height > 0)) issues.push(issue("DRC", "error", "DRC-004", `Footprint ${fp.reference ?? fp.id} has a pad with invalid dimensions.`, { footprintId: fp.id }));
      const netId = pad.netId;
      if (netId !== undefined && !netIndex.nets.some(n => n.id === netId)) issues.push(issue("DRC", "error", "DRC-005", `Footprint ${fp.reference ?? fp.id} has a pad referencing a missing schematic net.`, { footprintId: fp.id, netId }));
    }
    const b = (() => { try { return footprintBBox(fp); } catch { return { x: fp.x, y: fp.y, w: 0, h: 0 }; } })();
    if (b.x < 0 || b.y < 0 || b.x + b.w > pcb.width || b.y + b.h > pcb.height) {
      issues.push(issue("DRC", "warning", "DRC-006", `Footprint ${fp.reference ?? fp.id} extends outside the PCB board outline.`, { footprintId: fp.id, location: { x: fp.x, y: fp.y } }));
    }
  }

  for (const track of pcb.tracks ?? []) {
    if (!(track.width > 0)) issues.push(issue("DRC", "error", "DRC-007", `Track ${track.id} has an invalid width.`));
    if (track.netId !== undefined && !netIndex.nets.some(n => n.id === track.netId)) issues.push(issue("DRC", "error", "DRC-008", `Track ${track.id} references a missing schematic net.`, { netId: track.netId }));
    for (const p of track.points) {
      if (p.x < 0 || p.y < 0 || p.x > pcb.width || p.y > pcb.height) issues.push(issue("DRC", "warning", "DRC-009", `Track ${track.id} extends outside the board.`, { location: p }));
    }
  }

  // Basic copper clearance check between pads on different nets.
  const pads: { fp: PcbFootprint; pad: PcbFootprintPad; x: number; y: number }[] = [];
  for (const fp of pcb.footprints ?? []) for (const pad of fp.pads) { const p = padAbsPosition(fp, pad); pads.push({ fp, pad, ...p }); }
  for (let i = 0; i < pads.length; i++) {
    for (let j = i + 1; j < pads.length; j++) {
      const a = pads[i], b = pads[j];
      if (a.pad.netId !== undefined && a.pad.netId === b.pad.netId) continue;
      const clearance = Math.max(a.pad.width, a.pad.height) / 2 + Math.max(b.pad.width, b.pad.height) / 2;
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (d < clearance * 0.85) {
        issues.push(issue("DRC", "error", "DRC-010", `Pads ${a.fp.reference ?? a.fp.id}.${a.pad.number ?? a.pad.name} and ${b.fp.reference ?? b.fp.id}.${b.pad.number ?? b.pad.name} violate basic copper clearance.`, { footprintId: a.fp.id, location: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } }));
      }
    }
  }

  return issues;
}

export function runDesignChecks(schematic: SchematicDoc, pcb?: PcbDoc): DesignCheckResult {
  const erc = runERC(schematic);
  const drc = runDRC(schematic, pcb);
  const all = [...erc, ...drc];
  return { erc, drc, errors: all.filter(i => i.severity === "error"), warnings: all.filter(i => i.severity === "warning"), passed: !all.some(i => i.severity === "error"), checkedAt: Date.now() };
}
