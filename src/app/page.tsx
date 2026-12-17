'use client';
import { useState, useCallback, useRef, useEffect } from 'react';
import dynamic from 'next/dynamic';
import { STATUS_ORDER, canonicalStatus } from '@/lib/status';

const QRScanner = dynamic(() => import('@/components/QRScanner'), { ssr: false });

// ─── Tipos ───────────────────────────────────────────────────────────────────

interface SearchResult {
  key: string;
  summary: string;
  status: string;
  parent: string;
}

interface IssueDetail {
  key: string;
  summary: string;
  status: string;
  parent: string;
  cliente: string;
  documento: string;
  tipo: string;
  largura: string;
  altura: string;
  modelo: string;
  localizacao: string;
  localizacaoFieldId: string | null;
  localizacaoOptions: Array<{ id: string; value: string }>;
}

interface Transition {
  id: string;
  name: string;
  toStatus: string;
}

/** Resposta de /api/issue/[key]/irmaos: a issue lida e as irmãs da mesma Task */
interface Irmaos {
  task: string | null;
  subtasks: Array<{ key: string; summary: string; status: string; modelo: string; localizacao: string }>;
}

/** Uma linha do resultado de /api/issue/[key]/lote */
interface ResultadoLote {
  key: string;
  ok: boolean;
  de: string;
  para: string;
  motivo?: string;
}

// ─── Helpers de status ────────────────────────────────────────────────────────

const STATUS_STYLES: Record<string, { bg: string; text: string; border: string }> = {
  'Tarefas Pendentes': { bg: 'bg-[#f3f2f5]',  text: 'text-[#332d50]',  border: 'border-[#cecbd6]' },
  'Em Andamento':      { bg: 'bg-amber-100',  text: 'text-amber-700',  border: 'border-[#f8b450]' },
  'Concluido':         { bg: 'bg-[#deeee5]',text: 'text-[#22563c]',border: 'border-emerald-400' },
  'Expedido':          { bg: 'bg-[#e8e6f9]',   text: 'text-[#413975]',   border: 'border-[#938bc7]'   },
};

const STATUS_ACTIVE: Record<string, string> = {
  'Tarefas Pendentes': 'bg-[#625e73]  text-white border-[#625e73]',
  'Em Andamento':      'bg-[#eda333]  text-[#100b29] border-[#eda333]',
  'Concluido':         'bg-[#327453] text-white border-[#327453]',
  'Expedido':          'bg-[#50468e]   text-white border-[#50468e]',
};

const STATUSES: readonly string[] = STATUS_ORDER;

function StatusBadge({ status }: { status: string }) {
  const s = STATUS_STYLES[status] ?? { bg: 'bg-gray-100', text: 'text-gray-600', border: 'border-gray-300' };
  return (
    <span className={`inline-block px-2 py-0.5 text-xs font-bold border-l-4 ${s.bg} ${s.text} ${s.border}`}>
      {status}
    </span>
  );
}

// ─── Componente principal ────────────────────────────────────────────────────

export default function Home() {
  const [tab, setTab]             = useState<'scan' | 'search'>('scan');
  const [showScanner, setShowScanner] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [searching, setSearching]     = useState(false);

  const [recentes, setRecentes] = useState<string[]>([]);
  const [issue, setIssue]             = useState<IssueDetail | null>(null);
  const [transitions, setTransitions] = useState<Transition[]>([]);
  const [loadingIssue, setLoadingIssue] = useState(false);

  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [updatingLoc, setUpdatingLoc]       = useState(false);
  const [selectedLoc, setSelectedLoc]       = useState('');
  const [toast, setToast]                   = useState('');

  // Aplicar a todas as subtasks da Task. Desmarca a cada leitura: ninguém
  // deve alterar uma task inteira por ter esquecido a opção ligada.
  const [irmaos, setIrmaos]                 = useState<Irmaos | null>(null);
  const [emLote, setEmLote]                 = useState(false);
  const [naoMudaram, setNaoMudaram]         = useState<ResultadoLote[]>([]);

  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ── Toast ──────────────────────────────────────────────────────────────────
  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 2500);
  };

  // ── Carrega issue ──────────────────────────────────────────────────────────
  const loadIssue = useCallback(async (key: string) => {
    const k = key.trim().toUpperCase();
    if (!k) return;
    setLoadingIssue(true);
    setIssue(null);
    setTransitions([]);
    setIrmaos(null);
    setEmLote(false);
    setNaoMudaram([]);
    try {
      const [issueRes, transRes, irmaosRes] = await Promise.all([
        fetch(`/api/issue/${k}`).then((r) => r.json()),
        fetch(`/api/issue/${k}/transitions`).then((r) => r.json()),
        // Opcional: se falhar, a leitura segue normal, só sem a opção de lote
        fetch(`/api/issue/${k}/irmaos`).then((r) => r.json()).catch(() => null),
      ]);
      if (issueRes.error) throw new Error(issueRes.error);
      setIssue(issueRes);
      setRecentes(keys => [issueRes.key, ...keys.filter(k => k !== issueRes.key)].slice(0, 5));
      setSelectedLoc(issueRes.localizacao ?? '');
      setTransitions(Array.isArray(transRes) ? transRes : []);
      setIrmaos(irmaosRes && !irmaosRes.error ? irmaosRes : null);
    } catch (e) {
      showToast(`Erro: ${e}`);
    } finally {
      setLoadingIssue(false);
    }
  }, []);

  // ── QR scan ────────────────────────────────────────────────────────────────
  const handleScan = useCallback((text: string) => {
    setShowScanner(false);
    // O QR contém o ID da subtask (ex: PROJ-123)
    const match = text.match(/([A-Z]+-\d+)/i);
    const key = match ? match[1].toUpperCase() : text.trim();
    loadIssue(key);
  }, [loadIssue]);

  // ── Busca manual ────────────────────────────────────────────────────────────
  const handleSearchChange = (v: string) => {
    setSearchQuery(v);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    if (!v.trim()) { setSearchResults([]); return; }
    searchTimer.current = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(v)}`);
        const data = await res.json();
        setSearchResults(Array.isArray(data) ? data : []);
      } finally {
        setSearching(false);
      }
    }, 500);
  };

  // ── Lote: todas as subtasks da Task ────────────────────────────────────────
  // Só existe para subtask de uma Task com mais de uma subtask
  const lote = irmaos?.task && irmaos.subtasks.length > 1 ? irmaos : null;
  const emLoteAtivo = emLote && lote !== null;

  const recarregarIrmaos = (key: string) => {
    fetch(`/api/issue/${key}/irmaos`)
      .then((r) => r.json())
      .then((d) => { if (d && !d.error) setIrmaos(d); })
      .catch(() => {});
  };

  const postLote = async (key: string, body: object): Promise<{
    resultados: ResultadoLote[];
    updated: Array<{ key: string; status: string }>;
  }> => {
    const res = await fetch(`/api/issue/${key}/lote`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (data.error) throw new Error(data.error);
    return { resultados: data.resultados ?? [], updated: data.updated ?? [] };
  };

  // ── Atualiza status ─────────────────────────────────────────────────────────
  const handleStatusChange = async (statusName: string) => {
    if (!issue || updatingStatus) return;
    const tr = transitions.find(
      (t) => t.toStatus.toLowerCase() === statusName.toLowerCase(),
    );
    // Em lote, a lida já no status escolhido não precisa de transição: o
    // clique ainda serve para levar as irmãs até ele
    const jaNoStatus = canonicalStatus(issue.status) === canonicalStatus(statusName);
    if (!tr && !(emLoteAtivo && jaNoStatus)) {
      showToast(`Transição "${statusName}" não disponível`);
      return;
    }

    setUpdatingStatus(true);
    setNaoMudaram([]);
    const prev = issue.status;
    setIssue((i) => i ? { ...i, status: statusName } : i);   // optimistic

    try {
      let cascata: Array<{ key: string; status: string }>;
      let resumo = `Status → ${statusName}`;
      if (emLoteAtivo) {
        const { resultados, updated } = await postLote(issue.key, {
          acao: 'status', transitionId: tr?.id, status: statusName,
        });
        cascata = updated;
        resumo = `${resultados.filter((r) => r.ok).length}/${resultados.length} quadros → ${statusName}`;
        setNaoMudaram(resultados.filter((r) => !r.ok));
        recarregarIrmaos(issue.key);
      } else {
        const res = await fetch(`/api/issue/${issue.key}/transitions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ transitionId: tr!.id }),   // fora do lote o guard exige tr
        });
        const data = await res.json();
        if (data.error) throw new Error(data.error);
        cascata = data.updated ?? [];
      }
      showToast(
        cascata.length > 0
          ? `${resumo} · ${cascata.map((u) => `${u.key} → ${u.status}`).join(' · ')}`
          : resumo,
      );
      // Recarrega transições disponíveis
      fetch(`/api/issue/${issue.key}/transitions`)
        .then((r) => r.json())
        .then((d) => { if (Array.isArray(d)) setTransitions(d); });
    } catch (e) {
      setIssue((i) => i ? { ...i, status: prev } : i);
      showToast(`Erro: ${e}`);
    } finally {
      setUpdatingStatus(false);
    }
  };

  // ── Atualiza Localização ────────────────────────────────────────────────────
  const handleLocalizacaoSave = async () => {
    if (!issue || !issue.localizacaoFieldId || updatingLoc) return;
    setUpdatingLoc(true);
    setNaoMudaram([]);
    try {
      if (emLoteAtivo) {
        const { resultados } = await postLote(issue.key, {
          acao: 'localizacao', fieldId: issue.localizacaoFieldId, value: selectedLoc,
        });
        setNaoMudaram(resultados.filter((r) => !r.ok));
        if (resultados.some((r) => r.key === issue.key && r.ok)) {
          setIssue((i) => i ? { ...i, localizacao: selectedLoc } : i);
        }
        showToast(`${resultados.filter((r) => r.ok).length}/${resultados.length} quadros → ${selectedLoc}`);
        recarregarIrmaos(issue.key);
        return;
      }
      const res = await fetch(`/api/issue/${issue.key}/localizacao`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fieldId: issue.localizacaoFieldId, value: selectedLoc }),
      });
      const data = await res.json();
      if (data.error) throw new Error(data.error);
      setIssue((i) => i ? { ...i, localizacao: selectedLoc } : i);
      showToast('Localização atualizada');
    } catch (e) {
      showToast(`Erro: ${e}`);
    } finally {
      setUpdatingLoc(false);
    }
  };

  // ── Limpar tela ─────────────────────────────────────────────────────────────
  const handleClear = () => {
    setIssue(null);
    setTransitions([]);
    setIrmaos(null);
    setEmLote(false);
    setNaoMudaram([]);
    setSearchQuery('');
    setSearchResults([]);
  };

  // ── Render ──────────────────────────────────────────────────────────────────
  return (
    <div className="min-h-screen bg-[#e8e7eb] text-[#120c30] tabular-nums">
    <div className="max-w-xl mx-auto bg-[#faf9fa] min-h-screen flex flex-col">

      {/* Header */}
      <header className="bg-[#120c30] text-white sticky top-0 z-10">
        <div className="flex items-center justify-between px-5 py-3">
          <h1><img className="block w-28 h-auto brightness-0 invert" src="/shine.svg" alt="Shine PVC" width="1108" height="450" /></h1>
          {issue ? <button onClick={handleClear} className="font-semibold">Nova leitura</button>
            : <span className="text-xs leading-normal font-bold uppercase tracking-[.12em] text-[#cecbd6]">Produção</span>}
        </div>
        {!issue && <nav className="[&>a]:py-[.85rem] [&>a]:px-[.2rem] [&>a:hover]:underline flex justify-around border-t border-white/15 text-sm font-medium">
          <a href="/quadros">Quadros</a>
          <a href="/expedicao" className="text-[#ffce80]">Expedição</a>
          <a href="/resumo">Resumo</a>
          <a href="/painel">Painel TV</a>
        </nav>}
      </header>

      <main className="flex-1 p-4 space-y-4">

        {/* Tabs (apenas quando não há issue carregada) */}
        {!issue && !loadingIssue && (
          <>
            <div className="flex rounded-[5px] overflow-hidden border border-[#cecbd6] bg-white">
              {(['scan', 'search'] as const).map((t) => (
                <button
                  key={t} aria-pressed={tab === t}
                  onClick={() => setTab(t)}
                  className={`flex-1 py-3 text-sm font-medium transition-colors ${
                    tab === t ? 'bg-[#120c30] text-white' : 'text-[#4c485f] hover:bg-[#faf9fa]'
                  }`}
                >
                  {t === 'scan' ? 'Ler etiqueta' : 'Digitar código'}
                </button>
              ))}
            </div>

            {/* Aba Scan */}
            {tab === 'scan' && (
              <section className="bg-[#120c30] text-white p-5 sm:p-7">
                <div className="flex items-center justify-between gap-4 mb-6">
                  <div>
                    <h2 className="text-2xl font-bold tracking-tight">Identificar quadro</h2>
                    <p className="mt-2 text-sm text-[#cecbd6]">Enquadre o código QR da etiqueta na câmera.</p>
                  </div>
                  <svg aria-hidden="true" viewBox="0 0 64 64" className="w-16 shrink-0" fill="none" stroke="currentColor" strokeWidth="3">
                    <path d="M3 19V3h16m26 0h16v16m0 26v16H45m-26 0H3V45" stroke="#ffce80"/>
                    <path d="M14 14h13v13H14zM37 14h13v13H37zM14 37h13v13H14zM37 37h6v6h7m-13 7h6m7-13v-3"/>
                  </svg>
                </div>
                <button onClick={() => setShowScanner(true)}
                  className="w-full bg-white text-[#100b29] py-4 rounded font-bold text-lg active:bg-[#e8e7eb]">
                  Abrir câmera
                </button>
              </section>
            )}

            {/* Aba Buscar */}
            {tab === 'search' && (
              <div className="bg-white rounded-[5px] p-4 shadow-sm border border-[#e8e7eb] space-y-3">
                <div className="flex items-center border border-[#cecbd6] rounded-[5px] overflow-hidden focus-within:ring-2 focus-within:ring-[#968fa7]">
                  <span className="px-3 py-3 bg-[#f3f2f5] text-[#625e73] font-mono text-sm border-r border-[#cecbd6] select-none whitespace-nowrap">
                    PROJ-
                  </span>
                  <input
                    type="number"
                    inputMode="numeric"
                    aria-label="Número do quadro" placeholder="Ex. 184"
                    value={searchQuery.replace(/^PROJ-/i, '')}
                    onChange={(e) => handleSearchChange(e.target.value ? `PROJ-${e.target.value}` : '')}
                    className="flex-1 px-3 py-3 text-sm outline-none bg-white"
                  />
                </div>
                {searching && (
                  <p className="text-center text-[#625e73] text-sm py-2">Buscando…</p>
                )}
                {searchResults.length > 0 && (
                  <ul className="divide-y divide-[#f3f2f5]">
                    {searchResults.map((r) => (
                      <li key={r.key}>
                        <button
                          onClick={() => { setSearchQuery(''); setSearchResults([]); loadIssue(r.key); }}
                          className="w-full text-left px-2 py-3 hover:bg-[#faf9fa] active:bg-[#f3f2f5] rounded-[5px]"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono font-bold text-[#120c30] text-sm">{r.key}</span>
                            <StatusBadge status={r.status} />
                          </div>
                          <p className="text-[#625e73] text-xs mt-0.5 truncate">{r.summary}</p>
                          {r.parent && <p className="text-[#625e73] text-xs">Caixilho: {r.parent}</p>}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            <section className="pt-4">
              <h2 className="text-xs leading-normal font-bold uppercase tracking-[.12em] text-[#4c485f] pb-3 border-b border-[#cecbd6]">Consultas recentes</h2>
              {recentes.length ? recentes.map(key => (
                <button key={key} onClick={() => loadIssue(key)}
                  className="flex w-full items-center justify-between py-3 border-b border-[#e8e7eb] hover:bg-[#f3f2f5]">
                  <strong className="font-mono">{key}</strong><span className="text-sm">Reabrir →</span>
                </button>
              )) : <p className="py-4 text-sm text-[#4c485f]">Os últimos cinco quadros que você abrir nesta página aparecem aqui.</p>}
            </section>
            <a href="/quadros" className="flex justify-between items-center border-t border-[#cecbd6] py-4">
              <span><strong>Localizar quadros</strong><small className="block text-[#4c485f]">Consulte os locais de coleta por projeto.</small></span>
              <span aria-hidden="true">→</span>
            </a>
          </>
        )}

        {/* Loading */}
        {loadingIssue && (
          <div className="bg-white rounded-[5px] p-10 text-center shadow-sm border border-[#e8e7eb]">
            <div className="text-4xl animate-spin mb-3">⏳</div>
            <p className="text-[#625e73] text-sm">Carregando quadro…</p>
          </div>
        )}

        {/* Painel do Issue */}
        {issue && !loadingIssue && (
          <div className="space-y-4">

            {/* Card de identificação */}
            <div className="bg-white border-t border-[#cecbd6] overflow-hidden">
              <div className="bg-[#120c30] px-4 py-3 flex items-center justify-between">
                <span className="font-mono font-bold text-white text-lg">{issue.key}</span>
                <StatusBadge status={issue.status} />
              </div>
              <div className="px-4 py-3 space-y-1 text-sm">
                <p className="font-semibold text-[#120c30]">{issue.summary}</p>
                {issue.parent && <p className="text-[#625e73] text-xs">Caixilho: {issue.parent}</p>}
                <div className="grid grid-cols-2 gap-x-4 gap-y-1 pt-2 text-xs text-[#4c485f]">
                  {issue.cliente   && <span><span className="font-medium">Cliente:</span> {issue.cliente}</span>}
                  {issue.documento && <span><span className="font-medium">Doc:</span> {issue.documento}</span>}
                  {issue.tipo      && <span><span className="font-medium">Tipo:</span> {issue.tipo}</span>}
                  {issue.modelo    && <span><span className="font-medium">Modelo:</span> {issue.modelo}</span>}
                  {(issue.largura || issue.altura) && (
                    <span className="col-span-2 font-semibold text-[#332d50]">
                      📐 {issue.largura} × {issue.altura} mm
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Aplicar a todas as subtasks da Task */}
            {lote && (
              <div className={`bg-white rounded-[5px] shadow-sm border-2 p-4 ${emLote ? 'border-[#f8b450]' : 'border-[#e8e7eb]'}`}>
                <label className="flex items-start gap-3 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={emLote}
                    onChange={(e) => { setEmLote(e.target.checked); setNaoMudaram([]); }}
                    disabled={updatingStatus || updatingLoc}
                    className="mt-0.5 w-5 h-5 shrink-0 accent-[#eda333]"
                  />
                  <span className="text-sm text-[#332d50]">
                    Aplicar aos <b>{lote.subtasks.length} quadros</b> do caixilho{' '}
                    <span className="font-mono font-semibold">{lote.task}</span>
                    <span className="block text-xs text-[#625e73] mt-0.5">
                      As alterações de etapa e localização afetam todos esses quadros.
                    </span>
                  </span>
                </label>

                {/* O que vai mudar — visível só com a opção ligada */}
                {emLote && (
                  <ul className="mt-3 divide-y divide-[#f3f2f5] border-t border-[#f3f2f5] text-xs">
                    {lote.subtasks.map((s) => (
                      <li key={s.key} className="flex items-center gap-2 py-1.5">
                        <span className={`font-mono ${s.key === issue.key ? 'font-bold text-[#120c30]' : 'text-[#4c485f]'}`}>
                          {s.key}
                        </span>
                        {s.modelo && <span className="text-[#625e73]">{s.modelo}</span>}
                        <span className="ml-auto flex items-center gap-2">
                          {s.localizacao && <span className="font-mono text-[#625e73]">{s.localizacao}</span>}
                          <StatusBadge status={s.status} />
                        </span>
                      </li>
                    ))}
                  </ul>
                )}

                {/* Irmãs que não mudaram na última ação em lote */}
                {naoMudaram.length > 0 && (
                  <div className="mt-3 rounded-[5px] bg-amber-50 border border-[#ffce80] px-3 py-2 text-xs text-amber-800">
                    <p className="font-semibold mb-1">
                      {naoMudaram.length} {naoMudaram.length === 1 ? 'quadro sem alteração' : 'quadros sem alteração'}
                    </p>
                    <ul className="space-y-0.5">
                      {naoMudaram.map((r) => (
                        <li key={r.key}>
                          <span className="font-mono">{r.key}</span> — {r.motivo ?? 'erro'}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            {/* Alterar Status */}
            <div className={`bg-white rounded-[5px] shadow-sm p-4 ${emLoteAtivo ? 'border-2 border-[#f8b450]' : 'border border-[#e8e7eb]'}`}>
              <h2 className="font-semibold text-[#332d50] text-sm mb-3">
                Alterar Status
                {emLoteAtivo && <span className="ml-2 font-normal text-amber-700">em lote · {lote?.subtasks.length} quadros</span>}
              </h2>
              <div className="grid grid-cols-2 gap-2">
                {STATUSES.map((s) => {
                  const isActive = issue.status === s;
                  const isAvailable = transitions.some((t) => t.toStatus.toLowerCase() === s.toLowerCase());
                  const style = STATUS_STYLES[s] ?? { bg: 'bg-gray-100', text: 'text-gray-600', border: 'border-gray-200' };
                  const activeStyle = STATUS_ACTIVE[s] ?? 'bg-gray-500 text-white border-gray-500';

                  return (
                    <button
                      key={s}
                      disabled={updatingStatus || (!isAvailable && !isActive)}
                      onClick={() => handleStatusChange(s)}
                      className={`py-3 px-2 rounded-[5px] border-2 text-sm font-medium transition-all
                        ${isActive ? activeStyle : `${style.bg} ${style.text} ${style.border}`}
                        ${!isAvailable && !isActive ? 'opacity-40 cursor-not-allowed' : 'active:scale-95'}
                      `}
                    >
                      {isActive && '✓ '}{s}
                    </button>
                  );
                })}
              </div>
              {updatingStatus && (
                <p className="text-center text-[#625e73] text-xs mt-2">Atualizando…</p>
              )}
            </div>

            {/* Alterar Localização */}
            {issue.localizacaoFieldId && (
              <div className={`bg-white rounded-[5px] shadow-sm p-4 ${emLoteAtivo ? 'border-2 border-[#f8b450]' : 'border border-[#e8e7eb]'}`}>
                <h2 className="font-semibold text-[#332d50] text-sm mb-3">
                  Localização
                  {emLoteAtivo && <span className="ml-2 font-normal text-amber-700">em lote · {lote?.subtasks.length} quadros</span>}
                </h2>
                {issue.localizacaoOptions.length > 0 ? (
                  <select
                    value={selectedLoc}
                    onChange={(e) => setSelectedLoc(e.target.value)}
                    className="w-full border border-[#cecbd6] rounded-[5px] px-3 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#968fa7] bg-white"
                  >
                    <option value="">— selecione —</option>
                    {issue.localizacaoOptions.map((o) => (
                      <option key={o.id} value={o.value}>{o.value}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={selectedLoc}
                    onChange={(e) => setSelectedLoc(e.target.value)}
                    placeholder="Digite a localização"
                    className="w-full border border-[#cecbd6] rounded-[5px] px-3 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#968fa7]"
                  />
                )}
                <button
                  disabled={
                    updatingLoc || (emLoteAtivo
                      // Em lote a lida pode já estar certa e as irmãs não; vazio
                      // em lote apagaria a localização da task inteira
                      ? !selectedLoc || !!lote?.subtasks.every((s) => s.localizacao === selectedLoc)
                      : selectedLoc === issue.localizacao)
                  }
                  onClick={handleLocalizacaoSave}
                  className="mt-3 w-full bg-[#120c30] text-white py-3 rounded-[5px] font-medium text-sm
                    disabled:opacity-40 active:bg-[#332d50] transition-colors"
                >
                  {updatingLoc
                    ? 'Salvando…'
                    : emLoteAtivo ? `Salvar em ${lote?.subtasks.length} quadros` : 'Salvar localização'}
                </button>
                {issue.localizacao && (
                  <p className="text-[#625e73] text-xs mt-1 text-center">
                    Atual: <span className="font-medium text-[#4c485f]">{issue.localizacao}</span>
                  </p>
                )}
              </div>
            )}

          </div>
        )}
      </main>

      {/* Scanner modal */}
      {showScanner && (
        <QRScanner
          onScan={handleScan}
          onClose={() => setShowScanner(false)}
        />
      )}

      {/* Toast */}
      {toast && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 bg-[#120c30] text-white text-sm
          px-5 py-3 rounded-[5px] shadow-lg z-50 w-max max-w-[calc(100vw-2rem)] text-center">
          {/* Quebra linha em vez de vazar da tela: o resumo do lote e a
              cascata passam da largura de um celular */}
          {toast}
        </div>
      )}
    </div>
    </div>
  );
}

