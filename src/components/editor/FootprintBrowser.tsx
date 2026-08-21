import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, ChevronRight, Download, ExternalLink, FolderOpen, Library, RefreshCw, Search, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useI18n } from "@/i18n";
import { classifyFootprintMountingType, kicadFootprintLibrary, kicadFootprintRuntime, type KicadFootprintLibraryEntry, type KicadFootprintModel, type KicadFootprintRuntime } from "@/lib/kicad/footprint";
import { KicadFootprintRenderer, nativeFootprintBounds } from "./KicadFootprintRenderer";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImport?: (footprint: KicadFootprintModel) => void;
  onGenerate?: () => void;
  /** Assignment mode selects a library footprint for a schematic component without placing it on the PCB. */
  selectionOnly?: boolean;
  onSelect?: (footprint: KicadFootprintModel) => void;
}

function FootprintPreview({ footprint }: { footprint: KicadFootprintModel | KicadFootprintRuntime | null }) {
  if (!footprint) return <div className="h-full grid place-items-center text-sm text-slate-500">Select a footprint</div>;
  const b = nativeFootprintBounds(footprint);
  const w = Math.max(1, b.maxX - b.minX), h = Math.max(1, b.maxY - b.minY);
  const pad = Math.max(1, Math.max(w, h) * 0.06);
  return (
    <svg viewBox={`${b.minX-pad} ${b.minY-pad} ${w+pad*2} ${h+pad*2}`} preserveAspectRatio="xMidYMid meet" className="w-full h-full rounded-xl bg-slate-950 border border-slate-800">
      <KicadFootprintRenderer footprint={footprint} reference="REF**" value={footprint.name} />
    </svg>
  );
}

export function FootprintBrowser({open,onOpenChange,onImport,onGenerate,selectionOnly=false,onSelect}:Props){
  const {lang}=useI18n();
  const [libraries,setLibraries]=useState<string[]>([]); const [library,setLibrary]=useState("");
  const [entries,setEntries]=useState<KicadFootprintLibraryEntry[]>([]); const [query,setQuery]=useState("");
  const [selected,setSelected]=useState<KicadFootprintModel|KicadFootprintRuntime|null>(null); const [view,setView]=useState<"libraries"|"footprints"|"preview">("libraries");
  const [loading,setLoading]=useState(false); const [loadingLibrary,setLoadingLibrary]=useState(false); const [loadingSelected,setLoadingSelected]=useState(false); const [error,setError]=useState<string|null>(null);
  const initialize=async()=>{setLoading(true);setError(null);try{await kicadFootprintLibrary.initialize();const libs=kicadFootprintLibrary.libraries();setLibraries(libs);setLibrary(cur=>cur||libs.find(x=>x==="Package_DIP")||libs[0]||"");}catch(e){setError(e instanceof Error?e.message:String(e));}finally{setLoading(false);}};
  useEffect(()=>{if(open){if(!kicadFootprintLibrary.isInitialized()) initialize();else {setLibraries(kicadFootprintLibrary.libraries()); setView("libraries");}}},[open]);
  const loadLibrary=async(name:string)=>{setLibrary(name);setLoadingLibrary(true);setError(null);try{const all=await kicadFootprintLibrary.ensureLibrary(name);setEntries([...all.filter(e=>e.library===name)]);setSelected(null);setQuery("");setView("footprints");}catch(e){setError(e instanceof Error?e.message:String(e));}finally{setLoadingLibrary(false);}};
  const filtered=useMemo(()=>entries.filter(e=>!query.trim()||`${e.library}:${e.name}`.toLowerCase().includes(query.toLowerCase())).slice(0,1000),[entries,query]);
  const loadEntry=async(entry:KicadFootprintLibraryEntry)=>{setLoadingSelected(true);setError(null);try{const model=await kicadFootprintLibrary.load(entry);const runtime=kicadFootprintRuntime.register(model);setSelected(runtime);setView("preview");}catch(e){setError(e instanceof Error?e.message:String(e));}finally{setLoadingSelected(false);}};
  const title=view==="libraries"?(lang==="ar"?"مكتبات KiCad الرسمية":"Official KiCad Libraries"):view==="footprints"?library:(selected?.name||"Footprint");
  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="max-w-none w-screen h-[100dvh] sm:w-[96vw] sm:h-[92vh] sm:max-w-[1100px] p-0 overflow-hidden bg-slate-950 border-slate-800 text-white rounded-none sm:rounded-xl">
    <DialogHeader className="px-4 py-3 border-b border-slate-800 shrink-0"><DialogTitle className="flex items-center gap-2 text-sm"><Library className="size-4 text-primary"/>{title}</DialogTitle></DialogHeader>
    <div className="flex flex-col h-[calc(100dvh-58px)] sm:h-[calc(92vh-58px)] min-h-0">
      {error&&<div className="m-3 p-3 rounded-lg border border-red-900/70 bg-red-950/30 text-xs text-red-200"><div className="flex items-start gap-2"><span className="flex-1 break-words">{error}</span><Button size="icon" variant="ghost" className="h-7 w-7" onClick={()=>setError(null)}><X className="size-4"/></Button></div></div>}
      <div className="flex-1 min-h-0 overflow-hidden">
        {view==="libraries" && <div className="h-full flex flex-col"><div className="p-3 border-b border-slate-800"><div className="text-xs text-slate-400 mb-2">{lang==="ar"?"اختر مكتبة لفتحها في صفحة مستقلة":"Select a library to open its footprints"}</div><div className="relative"><Search className="absolute start-3 top-2.5 size-4 text-slate-500"/><Input value={query} onChange={e=>setQuery(e.target.value)} placeholder={lang==="ar"?"بحث في المكتبات...":"Search libraries..."} className="h-9 ps-9 bg-slate-900 border-slate-700"/></div></div><ScrollArea className="flex-1"><div className="p-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">{(libraries.filter(l=>!query||l.toLowerCase().includes(query.toLowerCase()))).map(l=><button key={l} onClick={()=>loadLibrary(l)} className="text-start p-3 rounded-xl border border-slate-800 bg-slate-900/70 hover:bg-slate-800 hover:border-primary/40 active:scale-[.99] transition"><div className="font-medium text-sm truncate">{l}</div><div className="mt-1 text-[11px] text-slate-500">{kicadFootprintLibrary.isLibraryIndexed(l)?"Loaded":"Tap to browse"}</div><ChevronRight className="size-4 text-slate-600 mt-2"/></button>)}{loading&&<div className="p-4 text-xs text-slate-500">Loading libraries…</div>}</div></ScrollArea></div>}
        {view==="footprints" && <div className="h-full flex flex-col"><div className="p-3 border-b border-slate-800 flex gap-2"><Button size="icon" variant="outline" onClick={()=>setView("libraries")}><ArrowLeft className="size-4"/></Button><div className="relative flex-1"><Search className="absolute start-3 top-2.5 size-4 text-slate-500"/><Input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search footprints..." className="h-9 ps-9 bg-slate-900 border-slate-700"/></div><Button size="icon" variant="outline" onClick={()=>loadLibrary(library)} disabled={loadingLibrary}><RefreshCw className={`size-4 ${loadingLibrary?"animate-spin":""}`}/></Button></div><ScrollArea className="flex-1"><div className="p-3 grid grid-cols-1 sm:grid-cols-2 gap-2">{loadingLibrary?<div className="p-4 text-xs text-slate-500">Loading `.kicad_mod` files…</div>:filtered.map(e=><button key={e.path} onClick={()=>loadEntry(e)} className="text-start p-3 rounded-xl border border-slate-800 bg-slate-900/70 hover:border-primary/40"><div className="font-mono text-xs break-all">{e.name}</div><div className="text-[10px] text-slate-500 mt-1">{e.cached?"Cached":"Official KiCad"}</div></button>)}{!loadingLibrary&&!filtered.length&&<div className="p-4 text-xs text-slate-500">No footprints found.</div>}</div></ScrollArea></div>}
        {view==="preview" && <div className="h-full flex flex-col"><div className="p-3 border-b border-slate-800 flex items-center gap-2"><Button size="icon" variant="outline" onClick={()=>setView("footprints")}><ArrowLeft className="size-4"/></Button><div className="flex-1 min-w-0"><div className="font-mono text-xs truncate">{selected && ("libraryIdentifier" in selected ? selected.libraryIdentifier : selected.fullName)}</div></div><Button size="sm" variant="outline" onClick={()=>window.open(kicadFootprintLibrary.officialLibraryUrl(library),"_blank","noopener,noreferrer")}><ExternalLink className="size-3.5 me-1"/>GitLab</Button></div><div className="flex-1 min-h-0 p-3 grid grid-cols-1 md:grid-cols-[1fr_320px] gap-3"><div className="min-h-[260px]"><FootprintPreview footprint={selected}/></div><div className="border border-slate-800 rounded-xl bg-slate-900/70 p-4 overflow-auto"><div className="font-semibold text-sm">{selected?.name}</div><div className="grid grid-cols-2 gap-2 mt-3 text-xs"><div className="text-slate-500">Pads</div><div>{selected && ("GetPads" in selected ? selected.GetPads().length : selected.pads.length)}</div><div className="text-slate-500">Mounting</div><div>{selected&&classifyFootprintMountingType("GetRenderModel" in selected ? selected.GetRenderModel() : selected)}</div><div className="text-slate-500">Graphics</div><div>{selected && ("GetGraphicalItems" in selected ? selected.GetGraphicalItems().length : selected.graphics.length)}</div><div className="text-slate-500">3D Models</div><div>{selected && ("GetModels" in selected ? selected.GetModels().length : selected.models.length)}</div></div>{selected && (("diagnostics" in selected ? selected.diagnostics.length : selected.diagnostics.length) > 0) ? <div className="mt-4 p-2 rounded bg-amber-950/30 text-[11px] text-amber-300">{("diagnostics" in selected ? selected.diagnostics.length : selected.diagnostics.length)} compatibility diagnostics. Unsupported geometry is reported instead of silently discarded.</div> : null}<div className="mt-4 grid grid-cols-1 gap-2"><Button onClick={()=>{
  if (!selected) return;
  const model = "GetRenderModel" in selected ? selected.GetRenderModel() : selected;
  if (!model.library && library) model.library = library;
  if (selectionOnly) onSelect?.(model);
  else onImport?.(model);
}} disabled={!selected||loadingSelected}>{selectionOnly ? <><Download className="size-4 me-1"/>Assign Footprint</> : <><Download className="size-4 me-1"/>Import & Place</>}</Button>{!selectionOnly && onGenerate && <Button variant="outline" onClick={onGenerate}><Sparkles className="size-4 me-1"/>Generate New Footprint</Button>}</div></div></div></div>}
      </div>
      <div className="border-t border-slate-800 p-2 flex gap-2 text-[11px] text-slate-500"><span className="flex-1">KiCad official library · on-demand loading · local cache</span><Button size="sm" variant="ghost" onClick={initialize} disabled={loading}><RefreshCw className={`size-3.5 me-1 ${loading?"animate-spin":""}`}/>Refresh</Button></div>
    </div>
  </DialogContent></Dialog>;
}
