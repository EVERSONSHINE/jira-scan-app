import { Clock, Check, Truck, Play, Undo2, Square, LoaderCircle } from 'lucide-react';
import { STATUS_ORDER, canonicalStatus } from '@/lib/status';

const steps = [
  {name:'Pendente', action:'Voltar para pendente', icon:Square, color:'bg-slate-100 text-slate-700'},
  {name:'Em andamento', action:'Iniciar produção', icon:Clock, color:'bg-blue-50 text-blue-900'},
  {name:'Concluído', action:'Concluir produção', icon:Check, color:'bg-emerald-50 text-emerald-800'},
  {name:'Expedido', action:'Registrar expedição', icon:Truck, color:'bg-purple-50 text-purple-900'},
];
const indexOf = (status:string) => STATUS_ORDER.findIndex(s => s === canonicalStatus(status));

export function StatusBadge({status}:{status:string}) {
  const step = steps[indexOf(status)];
  if (!step) return <span>{status}</span>;
  return <span className={'inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-sm font-semibold '+step.color}>
    <step.icon size={17} aria-hidden/>{step.name}
  </span>;
}

type Props = {
  status:string; available:string[]; busy:boolean; batch?:boolean;
  onChange:(target:string)=>void;
};

export function StatusActions({status,available,busy,batch,onChange}:Props) {
  const current = indexOf(status);
  const choices = STATUS_ORDER.map((s,i)=>({s,i})).filter(({s,i}) =>
    i === current ? batch : available.some(t=>t.toLowerCase()===s.toLowerCase())
  ).sort((a,b)=>Number(b.i>current)-Number(a.i>current));
  return <div className="grid gap-3" aria-busy={busy}>
    {choices.map(({s,i})=>{
      const back = i < current;
      const Icon = back ? Undo2 : i===1 ? Play : steps[i].icon;
      const label = i===current ? 'Aplicar ao lote · '+steps[i].name
        : back ? 'Voltar para '+steps[i].name.toLowerCase() : steps[i].action;
      return <button key={s} disabled={busy} onClick={()=>onChange(s)}
        className={'shine-action '+(i===current+1?'bg-slate-800 text-white':'bg-white text-slate-800')}>
        <Icon aria-hidden/>{label}
      </button>;
    })}
    {busy ? <p role="status" className="flex gap-2"><LoaderCircle className="animate-spin"/>Atualizando…</p>
      : !choices.length && <p className="text-sm">Nenhuma alteração disponível.</p>}
  </div>;
}
