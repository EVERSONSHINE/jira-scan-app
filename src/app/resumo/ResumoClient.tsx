'use client';
import styles from './Resumo.module.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { OUTROS, STATUS_CHART } from '@/lib/status';
import { marcarSucesso } from '@/lib/autoreload';

const POLL_MS = 15_000;

// ─── Tipos (espelham /api/resumo) ────────────────────────────────────────────

interface QuadroNode {
  key: string; status: string; modelo: string; tipo: string;
  loc: string; largura: string; altura: string;
}
interface TipoModeloRow { tipo: string; modelo: string; total: number; concluido: number; expedido: number }
interface LevelTotals { total: number; porStatus: Record<string, number> }
type Urgency = 'atrasado' | 'parado' | 'prod' | 'pend' | 'concl' | 'exped';
interface ProjetoNode {
  key: string; summary: string; cliente: string; documento: string; status: string;
  duedate: string | null; lastMove: string | null; concluidoAt: string | null;
  urgency: Urgency; urgencyDias: number | null; pct: number;
  subtarefas: { total: number; concluidas: number; pendentes: number };
  counts: { total: number; porStatus: Record<string, number> };
  porTipoModelo: TipoModeloRow[];
  cores: string[];
  locais: string[];
  quadros: QuadroNode[];
}
interface ResumoData {
  kpis: {
    conclusaoPct: number; quadrosProntos: number; quadrosTotal: number;
    risco: { total: number; parados: number; atrasados: number };
    expedidosHoje: number | null; expedidosSemana: number | null;
    emProducao: { projetos: number; caixilhos: number; quadrosFila: number };
  };
  niveis: { projetos: LevelTotals; caixilhos: LevelTotals; marcos: LevelTotals; folhas: LevelTotals };
  projetos: ProjetoNode[];
  /** Quantos dos primeiros `projetos` são o bloco de recém-concluídos */
  destaqueCount: number;
  semProjeto: Array<{ key: string; summary: string; status: string }>;
  fetchedAt: string;
}

const iconesCategoria: Record<keyof ResumoData['niveis'], string> = {
  projetos: 'M2 20h20M4 20V4h10v16m0-11h6v11M8 8h2m-2 4h2m-2 4h2',
  caixilhos: 'M3 4h18v16H3zM12 4v16M3 10h18',
  marcos: 'M3 3h18v18H3zM7 7h10v10H7z',
  folhas: 'M8 17H3V2h12v5M8 7h12v15H8zM17 13v3M11 12l2-2',
};

function progressoCategoria(id: keyof ResumoData['niveis'], { total, porStatus }: LevelTotals) {
  const prontos = (porStatus.Concluido ?? 0) + (porStatus.Expedido ?? 0);
  const pendentes = porStatus['Tarefas Pendentes'] ?? 0;
  const emCurso = id === 'projetos' || id === 'caixilhos'
    ? (porStatus['Em Andamento'] ?? 0)
    : null;
  return { total, prontos, pendentes, emCurso };
}

const diaLocal = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' });
function dia(iso: string) {
  if (!Number.isFinite(Date.parse(iso))) return NaN;
  const data = iso.length === 10 ? iso : diaLocal.format(new Date(iso));
  return Date.parse(data) / 86400000;
}

function classificar(p: ProjetoNode, hoje: number) {
  const { total, pendentes: faltam, concluidas } = p.subtarefas;
  const pronto = total > 0 && concluidas === total;
  const prazo = p.duedate ? dia(p.duedate) - hoje : Infinity;
  const atraso = faltam > 0 && (prazo < 0 || (!p.duedate && p.urgency === 'atrasado'));
  const perto = faltam > 0 && prazo >= 0 && prazo <= 3;
  const dias = p.lastMove ? hoje - dia(p.lastMove) : p.urgency === 'parado' ? p.urgencyDias : null;
  const parado = faltam > 0 && (p.urgency === 'parado' || (dias != null && dias > 7));
  const risco = atraso || perto || parado;
  const ordem = atraso ? 0 : perto ? 1 : parado ? 2 : faltam ? 3 : 4;
  const aviso = [
    atraso ? 'Prazo vencido' : perto ? prazo === 0 ? 'Vence hoje' : prazo === 1 ? 'Vence amanhã' : `Vence em ${prazo} dias` : '',
    parado ? dias && dias > 0 ? `Sem movimento há ${dias} dias` : 'Sem movimento recente' : '',
  ].filter(Boolean).join(' · ');
  return { p, risco, ordem, prazo, aviso, pronto, atraso, parado };
}
type Linha = ReturnType<typeof classificar>;
function nf(n: number) {
  return n.toLocaleString('pt-BR');
}
function fmtData(iso: string | null) {
  if (!iso) return '';
  const d = new Date(iso.length <= 10 ? `${iso}T12:00:00` : iso);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
}

// ─── Peças visuais ───────────────────────────────────────────────────────────

function Dot({ status }: { status: string }) {
  const map = STATUS_CHART;
  return (
    <span className={`inline-block w-2 h-2 rounded-full shrink-0 ${map[status] ?? map[OUTROS]}`} aria-hidden />
  );
}

function Barra({ total, concluidas }: ProjetoNode['subtarefas']) {
  const percentual = total > 0 ? 100 * concluidas / total : 0;
  const rotulo = percentual > 99 && percentual < 100 ? '>99' : Math.round(percentual);
  return (
    <div className={styles.trilho} role="progressbar" aria-label="Subtarefas concluídas"
      aria-valuenow={percentual} aria-valuemin={0} aria-valuemax={100}>
      <div><span style={{ width: `${percentual}%` }} /></div>
      <strong>{rotulo}%</strong>
    </div>
  );
}

type CardSize = 'tv' | 'desk';

interface Theme { muted: string; faint: string; divider: string }

const ordemLocal = new Intl.Collator('pt-BR', { numeric: true });

function corLocal(codigo: string) {
  switch (codigo[0]) {
    case 'C': return '#075E70';
    case 'D': return '#53438B';
    case 'P': return '#895000';
    case '—': return '#858994';
    default: return '#39414C';
  }
}

// Opções de customfield_10093 no Jira (editmeta.allowedValues).
function localValido(valor?: string | null) {
  const codigo = valor?.trim().toUpperCase() ?? '';
  return /^(?:[CD]0[1-8]|P0[1-5])$/.test(codigo) ? codigo : '';
}

function locaisDoProjeto(p: ProjetoNode) {
  const codigos = new Set<string>();
  for (const valor of [...(p.locais ?? []), ...p.quadros.map(q => q.loc)]) {
    const codigo = localValido(valor);
    if (codigo) codigos.add(codigo);
  }
  return Array.from(codigos).sort(ordemLocal.compare);
}

function ProjetoCard({
  linha, size, theme, expanded, onToggle,
}: {
  linha: Linha; size: CardSize; theme: Theme;
  expanded?: boolean; onToggle?: () => void;
}) {
  const p = linha.p;
  const locais = useMemo(() => locaisDoProjeto(p), [p]);
  const { concluidas, pendentes, total } = p.subtarefas;
  const { aviso, atraso, parado, prazo } = linha;
  const destaquePrazo = prazo <= 0 ? styles.venceHojeOuVencido
    : prazo <= 3 ? styles.venceEmBreve : undefined;
  const nome = p.cliente || p.summary || p.key;
  const alerta = atraso ? 'Vencido' : prazo === 0 ? 'Vence hoje'
    : prazo <= 3 ? `Vence em ${prazo} d` : '';
  const sinais = [alerta, parado && 'Parado'].filter(Boolean).join(' · ');
  return (
    <article className={styles.project} tabIndex={size === 'tv' ? 0 : undefined}>
      <div className={styles.identity}>
        <h3 title={nome}>{nome}</h3>
        <span className="font-mono text-slate-600">{p.key}</span>
        {aviso && <b className={atraso || parado ? 'text-red-700' : 'text-amber-800'}
          title={aviso} aria-label={aviso}>{sinais}</b>}
      </div>
      <div className={styles.progress}>
        <strong>{!total ? 'Sem subtarefas' : concluidas === total ? 'Concluído'
          : `${nf(pendentes)} ${pendentes === 1 ? 'pendente' : 'pendentes'}`}</strong>
        {!!total && <span>{nf(concluidas)} de {nf(total)} concluídas</span>}
      </div>
      <Barra {...p.subtarefas} />
      {pendentes > 0 && (p.status === 'Expedido' || p.status === 'Concluido') && (
        <p className="mt-1 font-semibold text-amber-800">
          Projeto {p.status === 'Expedido' ? 'expedido' : 'concluído'} · Conferir pendências no Jira
        </p>
      )}
      <div className={styles.dates}>
        <span>Prazo <b className={destaquePrazo}>{fmtData(p.duedate) || '—'}</b></span>
        <span>Mov. <b>{fmtData(p.lastMove) || '—'}</b></span>
      </div>
      <p className="mt-1 break-words text-gray-600">
        Locais:{' '}
        {(locais.length ? locais : ['—']).map((codigo, i) => (
          <span key={codigo}>
            {i > 0 && ', '}
            <span className="font-mono font-semibold tracking-wide" style={{ color: corLocal(codigo) }}>
              {codigo}
            </span>
          </span>
        ))}
      </p>
      {p.documento && <p className="text-slate-600 break-words">Doc. {p.documento}</p>}

      {size === 'desk' && onToggle && (
        <>
          <button
            onClick={onToggle}
            aria-expanded={!!expanded}
            className={`w-full mt-2 py-2 text-sm font-semibold ${theme.divider} ${theme.faint} hover:text-slate-700`}
          >
            {expanded ? 'Detalhes ▴' : 'Detalhes ▾'}
          </button>
          {expanded && (
            <div className="px-4 pb-4 space-y-2">
              {p.porTipoModelo.length > 0 && (
                <table className="w-full text-xs">
                  <thead>
                    <tr className={theme.faint}>
                      <th className="text-left font-semibold py-1">Tipo · Modelo</th>
                      <th className="text-right font-semibold py-1 pl-3">Total</th>
                      <th className="text-right font-semibold py-1 pl-3">Concl.</th>
                      <th className="text-right font-semibold py-1 pl-3">Exped.</th>
                    </tr>
                  </thead>
                  <tbody>
                    {p.porTipoModelo.map((r) => (
                      <tr key={`${r.tipo}|${r.modelo}`} className={`border-t ${theme.divider}`}>
                        <td className="py-1">{[r.tipo, r.modelo].filter(Boolean).join(' · ') || '(sem tipo/modelo)'}</td>
                        <td className="text-right py-1 pl-3 tabular-nums font-bold">{r.total}</td>
                        <td className="text-right py-1 pl-3 tabular-nums">{r.concluido}</td>
                        <td className="text-right py-1 pl-3 tabular-nums">{r.expedido}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {p.quadros.length > 0 && (
                <div className="overflow-auto max-h-64 border rounded-lg border-slate-200">
                  <table className="w-full text-xs">
                    <thead className="sticky top-0 bg-white">
                      <tr className={theme.faint}>
                        <th className="text-left font-semibold py-1 px-2">Quadro</th>
                        <th className="text-left font-semibold py-1 px-2">Modelo</th>
                        <th className="text-left font-semibold py-1 px-2">Tipo</th>
                        <th className="text-left font-semibold py-1 px-2">Loc.</th>
                        <th className="text-right font-semibold py-1 px-2">Medidas</th>
                        <th className="text-left font-semibold py-1 px-2">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {p.quadros.map((q) => (
                        <tr key={q.key} className={`border-t ${theme.divider}`}>
                          <td className="py-1 px-2 font-mono">{q.key}</td>
                          <td className="py-1 px-2">{q.modelo}</td>
                          <td className="py-1 px-2">{q.tipo}</td>
                          <td className="py-1 px-2 font-mono">{localValido(q.loc) || '—'}</td>
                          <td className="py-1 px-2 text-right tabular-nums whitespace-nowrap">
                            {q.largura && q.altura ? `${q.largura}×${q.altura}` : ''}
                          </td>
                          <td className="py-1 px-2 whitespace-nowrap">
                            <span className="inline-flex items-center gap-1">
                              {q.status === 'Expedido' ? 'Expedido' : q.status === 'Concluido' ? 'Concluído' : q.status === 'Tarefas Pendentes' ? 'Pendente' : '—'}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {p.cores.length > 0 && (
                <p className={`${theme.faint} text-[11px]`}>Cor: {p.cores.join(' · ')}</p>
              )}
            </div>
          )}
        </>
      )}
    </article>
  );
}

// ─── Componente principal ────────────────────────────────────────────────────

function useConclusoes(data: ResumoData | null) {
  const anteriores = useRef(new Map<string, string>());
  const [fila, setFila] = useState<{ codigo: string; projeto: string }[]>([]);
  const aviso = fila[0];

  useEffect(() => {
    if (!data) return;
    const atuais = new Map<string, string>();
    const novas = new Map<string, string>();
    for (const projeto of data.projetos) {
      for (const quadro of projeto.quadros) {
        atuais.set(quadro.key, quadro.status);
        const antes = anteriores.current.get(quadro.key);
        if (antes && antes !== 'Concluido' && quadro.status === 'Concluido') {
          novas.set(quadro.key, projeto.cliente || projeto.summary || projeto.key);
        }
      }
    }
    anteriores.current = atuais;
    if (!novas.size || document.hidden) return;
    const itens = Array.from(novas, ([codigo, projeto]) => ({ codigo, projeto }));
    setFila(filaAtual => [...filaAtual, ...itens]);
  }, [data]);

  useEffect(() => {
    if (!aviso) return;
    // Encerra no visto verde, antes de o SVG reiniciar o ciclo de 8 segundos.
    const timer = window.setTimeout(() => setFila(atual => atual.slice(1)), 7100);
    return () => window.clearTimeout(timer);
  }, [aviso]);

  return aviso;
}

export default function ResumoClient({ tv }: { tv: boolean }) {
  const [data, setData] = useState<ResumoData | null>(null);
  const aviso = useConclusoes(data);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState('');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const inFlight = useRef(false);

  const load = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const res = await fetch('/api/resumo');
      const json = await res.json().catch(() => null);
      if (!res.ok || json?.error) throw new Error(json?.error ?? `HTTP ${res.status}`);
      if (json.projetos.some((p: ProjetoNode) => !p.subtarefas)) {
        throw new Error('Aguardando a atualização dos totais de subtarefas.');
      }
      setData(json);
      setError(null);
      marcarSucesso();
      setUpdatedAt(new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }));
    } catch (e) {
      setError(String(e));
    } finally {
      inFlight.current = false;
    }
  }, []);

  useEffect(() => {
    load();
    const id = setInterval(() => { if (!document.hidden) load(); }, POLL_MS);
    return () => clearInterval(id);
  }, [load]);

  const surface = 'bg-[#eff0f1] text-slate-900';
  const card    = 'bg-slate-50 border-transparent border-t-slate-300';
  const muted   = 'text-slate-600';
  const faint   = 'text-slate-500';
  const divider = 'border-slate-200';
  const theme   = { card, muted, faint, divider };

  const linhas = useMemo(() => {
    const hoje = dia(new Date().toISOString());
    return (data?.projetos ?? []).map(p => classificar(p, hoje));
  }, [data]);
  const ativos = linhas.filter(l => !l.pronto && l.p.subtarefas.total)
    .sort((a,b) => a.ordem - b.ordem || a.prazo - b.prazo);
  const fechados = linhas.filter(l => l.pronto);
  const vazios = linhas.filter(l => !l.p.subtarefas.total);
  const grid = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!tv) return;
    function navegar(e: KeyboardEvent) {
      const el = grid.current;
      if (!el || !['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
      const cards = Array.from(el.querySelectorAll('article'));
      if (!cards.length) return;
      const i = cards.findIndex(c => c === document.activeElement);
      const cols = getComputedStyle(el).gridTemplateColumns.split(' ').length;
      const delta = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowDown' ? cols : -cols;
      const next = i < 0 ? 0 : Math.max(0, Math.min(cards.length - 1, i + delta));
      e.preventDefault();
      cards[next].focus({ preventScroll: true });
      cards[next].scrollIntoView({ block: 'nearest' });
    }
    window.addEventListener('keydown', navegar);
    return () => window.removeEventListener('keydown', navegar);
  }, [tv]);

  const grade = (lista: Linha[]) => (
    <div ref={lista === ativos ? grid : undefined} className={styles.grid}>
      {lista.map(l => <ProjetoCard key={l.p.key} linha={l} size={tv ? 'tv' : 'desk'} theme={theme}
        expanded={!!expanded[l.p.key]}
        onToggle={() => setExpanded(e => ({...e, [l.p.key]: !e[l.p.key]}))} />)}
    </div>
  );

  const k = data?.kpis;

  return (
    <div className={`min-h-screen ${surface}`}>
      <div className={styles.board} data-tv={tv}>
        {aviso && (
          <aside className={styles.conclusao} role="status" aria-atomic="true">
            <img key={aviso.codigo} src="/janela.svg" alt="" width="144" height="144" />
            <div>
              <strong>Quadro concluído</strong>
              <p>{aviso.projeto} · {aviso.codigo}</p>
            </div>
          </aside>
        )}
        <header className={styles.header}>
          <img src="/shine.svg" alt="Shine PVC" width="90" height="37" />
          <h1>Resumo da Produção</h1>
          <span className="mr-auto text-slate-600">{updatedAt && `Atualizado às ${updatedAt}`}</span>
          {k && <div className={styles.metrics}>
            <span><b>{nf(k.quadrosProntos)}/{nf(k.quadrosTotal)}</b> prontos · <b>{k.conclusaoPct}%</b></span>
            <span><b>{k.expedidosHoje ?? '—'}</b> expedidos hoje</span>
            <span><b>{nf(k.emProducao.quadrosFila)}</b> na fila</span>
          </div>}
        </header>

        {/* Erro */}
        {error && (
          <div className={`rounded-xl border px-4 py-3 bg-amber-50 border-amber-300 text-amber-700 ${tv ? 'text-lg' : 'text-sm'}`}>
            ⚠ Falha ao atualizar — {data ? 'mostrando últimos dados.' : 'tentando novamente.'}
            <span className="opacity-70"> ({error.slice(0, 120)})</span>
          </div>
        )}

        {!data && !error && (
          <p className={`text-center py-16 ${muted} ${tv ? 'text-2xl' : ''}`}>Carregando…</p>
        )}

        {data && k && (
          <>
            <section aria-label="Volume por etapa" className={styles.levels}>
              {(['projetos', 'caixilhos', 'marcos', 'folhas'] as const).map(id => {
                const { total, prontos, pendentes, emCurso } = progressoCategoria(id, data.niveis[id]);
                return (
                  <div key={id}>
                    <div className="flex justify-between items-baseline gap-1 flex-wrap">
                      <h2 className="relative pl-6 capitalize font-semibold">
                        <svg className="absolute left-0 top-1/2 -translate-y-1/2" aria-hidden="true" width="18" height="18" viewBox="0 0 24 24"
                          fill="none" stroke="currentColor" strokeWidth="1.8"
                          strokeLinecap="round" strokeLinejoin="round">
                          <path d={iconesCategoria[id]} />
                        </svg>
                        {id}
                      </h2>
                      <b>{emCurso === null
                        ? `${nf(pendentes)} ${pendentes === 1 ? 'pendente' : 'pendentes'}`
                        : `${nf(pendentes + emCurso)} a concluir`}</b>
                    </div>
                    <p className="text-slate-600">
                      {id === 'projetos' || id === 'caixilhos'
                        ? `${nf(emCurso ?? 0)} em produção · ${nf(prontos)}/${nf(total)} prontos`
                        : `${nf(prontos)}/${nf(total)} ${id === 'folhas' ? 'prontas' : 'prontos'}`}
                    </p>
                  </div>
                );
              })}
            </section>
            <div className={styles.tools}>
              <h2 className="font-bold">A concluir · {ativos.length}</h2>
              {ativos.some(l => l.risco) && <b className="text-red-700">{ativos.filter(l => l.risco).length} com alerta</b>}
              {tv && <span className="ml-auto text-slate-600">Use as setas para navegar</span>}
            </div>
            {grade(ativos)}
            <footer className={styles.footer}>
              <h2>Fechamento e expedição</h2>
              <span>Projetos concluídos <b>{fechados.length}</b></span>
              <span>Sem subtarefas <b>{vazios.length}</b></span>
              <span>Expedidos em 7 dias <b>{k.expedidosSemana ?? '—'}</b></span>
            </footer>
            {!tv && !!fechados.length && grade(fechados)}
            {!tv && !!vazios.length && grade(vazios)}
            {linhas.length === 0 && (
              <p className={`text-center py-10 ${faint}`}>Nenhum projeto encontrado.</p>
            )}

            {/* Caixilhos fora de projeto */}
            {!tv && data.semProjeto.length > 0 && (
              <section className={`rounded-xl border p-4 ${card}`}>
                <h2 className="font-semibold text-sm mb-2">Sem projeto</h2>
                <div className="flex flex-wrap gap-1.5">
                  {data.semProjeto.map((c) => (
                    <span key={c.key} title={`${c.summary} (${c.status})`}
                      className="flex items-center gap-1 bg-slate-50 border border-slate-200 rounded-full px-2 py-0.5 font-mono text-xs text-slate-600">
                      <Dot status={c.status} /> {c.key}
                    </span>
                  ))}
                </div>
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}

