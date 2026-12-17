'use client';
import { useState } from 'react';
import { StatusActions, StatusBadge } from '@/components/StatusActions';
import { STATUS_ORDER } from '@/lib/status';
import { logo } from '@/lib/logo';

export default function Teste(){
  const [i,set] = useState(0);
  const [busy,wait] = useState(false);
  function change(s:string){
    wait(true);
    setTimeout(()=>{set(STATUS_ORDER.findIndex(x=>x===s));wait(false)},650);
  }
  return <main className="max-w-lg mx-auto p-4">
    <header className="flex justify-between items-center py-5">
      <img src={logo} width="115" alt="Shine"/>
      <button disabled={busy} className="underline p-3" onClick={()=>set(0)}>Reiniciar</button>
    </header>
    <div className="bg-slate-800 text-white p-6 border-b-4 border-[#9b7957] rounded-t-xl">
      <p className="text-sm text-[#e5c3a2] font-semibold">SIMULAÇÃO · SEM GRAVAÇÃO NO JIRA</p>
      <h1 className="text-2xl font-bold mt-3">Controle de produção</h1>
    </div>
    <section className="bg-white p-5 rounded-b-xl shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2" aria-live="polite">
        <b>Quadro 041</b><StatusBadge status={STATUS_ORDER[i]}/>
      </div>
      <p className="text-sm mt-3">OP 2084 · Janela de correr<br/>1.200 × 1.000 mm · Branco</p>
      <h2 className="font-bold mb-4 mt-6 border-t pt-5">Alterar status</h2>
      <StatusActions status={STATUS_ORDER[i]} available={STATUS_ORDER.filter((_,j)=>Math.abs(i-j)===1)}
        busy={busy} onChange={change}/>
      {i===3 && <p className="text-emerald-800 mt-4" role="status">Expedição registrada na simulação.</p>}
    </section>
  </main>;
}
