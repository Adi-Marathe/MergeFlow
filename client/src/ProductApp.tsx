import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import {
  ArrowDownUp, ArrowLeft, ArrowRight, Check, CheckCircle2, ChevronDown, CircleAlert,
  Clock3, ExternalLink, GitBranch, GitFork, LoaderCircle, LogOut, RefreshCw, Search,
  ShieldCheck, Workflow, X,
} from "lucide-react";
import "./product.css";

const ForceGraphCanvas = lazy(() => import("./components/ForceGraphCanvas"));

const localHost = ["127.0.0.1", "localhost"].includes(window.location.hostname);
const API = (import.meta.env.VITE_API_URL || (localHost ? `${window.location.protocol}//localhost:3000` : "")).replace(/\/$/, "");

type Repository = {
  id: number;
  owner: string;
  name: string;
  fullName: string;
  description: string;
  visibility: "public" | "private";
  defaultBranch: string;
  primaryLanguage: string | null;
  openPullRequestCount: number | null;
  selected: boolean;
};
type PullRequest = {
  id: number; number: number; title: string; body: string; author: string; authorAssociation: string;
  url: string; headBranch: string; baseBranch: string; createdAt: string; updatedAt: string;
  draft: boolean; changedFiles: string[]; changedFileCount: number; additions: number; deletions: number;
  latestReviewState: string; group: "needs_you" | "waiting_on_author" | "stale" | "draft";
  score: number; reasons: string[]; affectedFiles: string[]; dependentCount: number;
  overlapNumbers: number[]; graphImpactComplete: boolean;
};
type GraphData = {
  status: string; schemaVersion: number; generatedAt: string | null; fileCount: number; edgeCount: number;
  warningCount: number; errorMessage: string; truncated: boolean;
  nodes: Array<{ path: string; group: string; importCount: number; dependentCount: number; pageRank: number }>;
  edges: Array<{ source: string; target: string }>;
};
type Job = { _id: string; status: string; stage: string; filesDiscovered: number; relationshipsFound: number; errorMessage: string };

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    ...init,
    credentials: "include",
    headers: { ...(init?.body ? { "content-type": "application/json" } : {}), ...init?.headers },
  });
  const payload = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) {
    const message = payload && typeof payload.error === "string" ? payload.error : "The request could not be completed.";
    throw Object.assign(new Error(message), { status: response.status, payload });
  }
  return payload as T;
}

async function signOutFromMergeFlow(): Promise<void> {
  try {
    await api("/api/auth/logout", { method: "POST" });
  } catch {
    // The logout endpoint also clears expired sessions; always leave the protected page.
  } finally {
    window.location.replace("/sign-in");
  }
}

function ageLabel(date: string): string {
  const days = Math.max(0, Math.floor((Date.now() - Date.parse(date)) / 86_400_000));
  return days === 0 ? "today" : `${days}d`;
}

function SignInPage() {
  const error = new URLSearchParams(window.location.search).get("error");
  const errors: Record<string, string> = {
    state: "This sign-in link expired or could not be verified. Please try again.",
    cancelled: "GitHub sign-in was cancelled.",
    github: "GitHub could not complete sign-in. Please try again.",
    configuration: "GitHub sign-in needs configuration. Contact the app administrator.",
  };
  return (
    <main className="auth-shell">
      <section className="auth-visual" aria-hidden="true">
        <div className="auth-graph-mark"><GitFork size={25} strokeWidth={1.7} /></div>
        <div className="auth-network">
          <svg viewBox="0 0 620 500" role="presentation">
            <g className="auth-network-edges">
              <path d="M56 98 184 156 284 72 387 163 535 86M63 247 184 156 244 293 387 163 481 321M82 402 244 293 358 408 481 321 542 420M284 72 358 408M56 98 63 247 82 402M535 86 542 420" />
              <path d="M184 156 387 163 481 321M244 293 387 163M284 72 481 321" />
            </g>
            <g className="auth-network-nodes">
              {[ [56,98],[184,156],[284,72],[387,163],[535,86],[63,247],[244,293],[481,321],[82,402],[358,408],[542,420],[130,346],[438,64],[316,230],[525,208] ].map(([x,y], index) => <circle key={index} cx={x} cy={y} r={index===1||index===3?7:5} className={index===3?"is-focus":""} />)}
            </g>
          </svg>
        </div>
        <p className="auth-visual-caption">A clearer view of what each change touches.</p>
      </section>
      <section className="auth-panel">
        <div className="auth-content">
          <a className="product-brand" href="/" aria-label="MergeFlow home"><span className="brand-mark"><GitFork size={18} /></span>MergeFlow</a>
          <p className="auth-eyebrow">READ ONLY BY DESIGN</p>
          <h1>Review the right pull request first.</h1>
          <p className="auth-description">Connect your GitHub App installation to see a ranked queue, backed by the files each pull request affects.</p>
          {error && <p className="inline-error" role="alert"><CircleAlert size={16} />{errors[error] ?? "Sign-in could not be completed."}</p>}
          <a className="button-primary product-button auth-continue" href={`${API}/api/auth/github`}><GitFork size={18} />Continue with GitHub<ArrowRight size={17} /></a>
          <div className="trust-note"><ShieldCheck size={18} /><span>MergeFlow uses read-only repository access. It never merges, closes, or writes to your pull requests.</span></div>
          <a className="auth-demo-link" href="/dashboard">Already connected? Open your dashboard <ArrowRight size={14} /></a>
        </div>
        <footer className="auth-footer"><span>Privacy</span><span>Terms</span><span className="mono">MERGEFLOW · MVP</span></footer>
      </section>
    </main>
  );
}

function ChooseRepositoriesPage() {
  const [repositories, setRepositories] = useState<Repository[]>([]);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [installRequired, setInstallRequired] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    api<{ repositories: Repository[] }>("/api/repositories")
      .then(({ repositories: rows }) => {
        if (!active) return;
        setRepositories(rows);
        setSelected(new Set(rows.filter((repo) => repo.selected).map((repo) => repo.id)));
      })
      .catch((reason: Error & { status?: number; payload?: { installPath?: string } }) => {
        if (!active) return;
        if (reason.status === 401) window.location.assign("/sign-in");
        else if (reason.status === 409) setInstallRequired(true);
        else setError(reason.message);
      })
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, []);

  const visible = repositories.filter((repo) => `${repo.fullName} ${repo.description} ${repo.primaryLanguage ?? ""}`.toLowerCase().includes(search.toLowerCase()));
  const toggle = (id: number) => setSelected((current) => {
    const next = new Set(current);
    next.has(id) ? next.delete(id) : next.add(id);
    return next;
  });
  const toggleAll = () => setSelected((current) => {
    const allVisibleSelected = visible.length > 0 && visible.every((repo) => current.has(repo.id));
    const next = new Set(current);
    visible.forEach((repo) => allVisibleSelected ? next.delete(repo.id) : next.add(repo.id));
    return next;
  });
  const continueSelection = async () => {
    setSaving(true); setError("");
    try {
      const result = await api<{ jobs: string[]; selectedRepositories: Array<{ id: number }>; nextPath: string }>("/api/repositories/selection", {
        method: "PUT", body: JSON.stringify({ repositoryIds: [...selected] }),
      });
      const params = new URLSearchParams();
      if (result.jobs.length) params.set("jobs", result.jobs.join(","));
      params.set("repos", result.selectedRepositories.map((repo) => repo.id).join(","));
      window.location.assign(`${result.nextPath}${params.size ? `?${params}` : ""}`);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not save repository selection."); setSaving(false); }
  };

  return (
    <main className="onboarding-page">
      <header className="onboarding-top"><a className="product-brand" href="/"><span className="brand-mark"><GitFork size={18} /></span>MergeFlow</a><span className="step-indicator"><Check size={14} /> Connect GitHub <span>/</span><b>2</b> Choose repositories <span>/</span><i>3</i> Build graph</span><button className="quiet-button" onClick={() => void signOutFromMergeFlow()}><LogOut size={15} />Sign out</button></header>
      <section className="repo-chooser">
        <div className="section-kicker">YOUR WORKSPACE</div>
        <h1>Choose repositories to track</h1>
        <p className="muted-copy">MergeFlow builds a dependency graph and ranks open pull requests in each repository you select.</p>
        {installRequired ? <div className="install-card"><div className="install-icon"><GitFork size={21} /></div><h2>Install the MergeFlow GitHub App</h2><p>Choose the repositories this installation can access. MergeFlow only requests read access.</p><a className="button-primary product-button" href={`${API}/api/auth/install`}>Install on GitHub <ArrowRight size={16} /></a></div> : <>
          <div className="repo-access-banner"><div><strong>Need another repository?</strong><span>Grant MergeFlow access on GitHub, then refresh this list.</span></div><div className="repo-access-actions"><a className="text-button" href={`${API}/api/auth/install/manage`} target="_blank" rel="noreferrer">Manage app access <ExternalLink size={14} /></a><button className="text-button" onClick={() => window.location.reload()}><RefreshCw size={14} />Refresh list</button></div></div>
          <div className="repo-toolbar"><label className="search-box"><Search size={17} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search repositories" aria-label="Search repositories" /></label><button className="text-button" onClick={toggleAll}>{visible.length > 0 && visible.every((repo) => selected.has(repo.id)) ? "Clear selection" : "Select all"}</button></div>
          {loading ? <div className="loading-card"><LoaderCircle className="spin" size={21} />Loading repositories from GitHub…</div> : error && repositories.length === 0 ? <div className="state-card error-card"><CircleAlert size={20} /><p>{error}</p><button className="button-secondary product-button" onClick={() => window.location.reload()}><RefreshCw size={15} />Retry</button></div> : repositories.length === 0 ? <div className="state-card"><Workflow size={22} /><h2>No repositories available</h2><p>Check that your GitHub App installation has repository access.</p></div> : <div className="repo-list" role="list">
            {visible.map((repo) => <button key={repo.id} role="listitem" className={`repo-option ${selected.has(repo.id) ? "is-selected" : ""}`} onClick={() => toggle(repo.id)} aria-pressed={selected.has(repo.id)}>
              <span className={`repo-check ${selected.has(repo.id) ? "checked" : ""}`}>{selected.has(repo.id) && <Check size={14} />}</span>
              <span className="repo-identity"><strong>{repo.fullName}</strong><small>{repo.description || repo.primaryLanguage || `Default branch: ${repo.defaultBranch}`}</small></span>
              <span className="repo-language">{repo.primaryLanguage || "Repository"}</span>
              <span className="repo-count">{repo.openPullRequestCount === null ? "PR count unavailable" : `${repo.openPullRequestCount} open ${repo.openPullRequestCount === 1 ? "PR" : "PRs"}`}</span>
              <span className={`visibility-pill ${repo.visibility}`}>{repo.visibility}</span>
            </button>)}
            {visible.length === 0 && <div className="state-card compact-state">No repositories match “{search}”.</div>}
          </div>}
          {error && repositories.length > 0 && <p className="inline-error" role="alert"><CircleAlert size={15} />{error}</p>}
          <div className="repo-footer"><span>{selected.size} selected · You can change this later in Settings.</span><button className="button-primary product-button" disabled={!selected.size || saving || loading} onClick={continueSelection}>{saving ? <><LoaderCircle className="spin" size={16} />Saving…</> : <>Track {selected.size} {selected.size === 1 ? "repository" : "repositories"}<ArrowRight size={16} /></>}</button></div>
        </>}
      </section>
    </main>
  );
}

function BuildingPage() {
  const params = new URLSearchParams(window.location.search);
  const jobIds = (params.get("jobs") ?? "").split(",").filter(Boolean);
  const repoIds = params.get("repos") ?? "";
  const [jobs, setJobs] = useState<Job[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!jobIds.length) { window.location.replace(`/dashboard?repos=${encodeURIComponent(repoIds)}`); return; }
    let active = true;
    const poll = async () => {
      try {
        const values = await Promise.all(jobIds.map((id) => api<{ job: Job }>(`/api/repositories/jobs/${id}`).then((result) => ({ ...result.job, _id: id }))));
        if (!active) return;
        setJobs(values);
        if (values.some((job) => job.status === "failed")) setError(values.find((job) => job.status === "failed")?.errorMessage || "Graph generation failed.");
        else if (values.every((job) => job.status === "completed")) window.location.replace(`/dashboard?repos=${encodeURIComponent(repoIds)}`);
      } catch (reason) { if (active) setError(reason instanceof Error ? reason.message : "Could not read graph job status."); }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 2_000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);

  return <main className="building-page"><a className="product-brand" href="/"><span className="brand-mark"><GitFork size={18} /></span>MergeFlow</a><section className="building-card"><div className="section-kicker">REPOSITORY SETUP</div><h1>Building your repository graph</h1><p className="muted-copy">This runs once per repository. We’re mapping file imports and preparing your open pull request queue.</p>
    <div className="build-jobs">{jobIds.map((id, index) => { const job = jobs.find((item) => item._id === id); return <article className="build-job" key={id}><div className="job-icon">{job?.status === "completed" ? <CheckCircle2 size={18} /> : job?.status === "failed" ? <CircleAlert size={18} /> : <LoaderCircle className="spin" size={18} />}</div><div className="job-copy"><strong>{job?.stage || "Queued"}</strong><small>{job?.filesDiscovered ?? 0} files discovered · {job?.relationshipsFound ?? 0} relationships</small>{job?.status === "failed" && <p className="job-error">{job.errorMessage}</p>}</div><span className="job-index">{index + 1}/{jobIds.length}</span></article>; })}</div>
    {error && <div className="inline-error" role="alert"><CircleAlert size={16} />{error}</div>}
    {error && <div className="building-actions"><a className="button-secondary product-button" href={`/dashboard?repos=${encodeURIComponent(repoIds)}`}>Open available dashboard</a><a className="text-button" href="/choose-repos">Back to repositories</a></div>}
  </section></main>;
}

function GraphView({ graph, selectedPR }: { graph: GraphData | null; selectedPR?: PullRequest }) {
  const [size, setSize] = useState({ width: 680, height: 450 });
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!container) return;
    const observer = new ResizeObserver(([entry]) => setSize({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(container);
    return () => observer.disconnect();
  }, [container]);
  const data = useMemo(() => ({
    nodes: (graph?.nodes ?? []).map((node) => ({ ...node, id: node.path })),
    links: (graph?.edges ?? []).map((edge) => ({ ...edge })),
  }), [graph]);
  const changed = new Set(selectedPR?.changedFiles ?? []);
  const affected = new Set(selectedPR?.affectedFiles ?? []);
  if (graph?.status === "failed") return <div className="graph-empty" role="alert"><CircleAlert size={20} /><span>{graph.errorMessage || "Graph generation failed."} Use refresh to try again.</span></div>;
  if (!graph || graph.status === "queued" || graph.status === "building") return <div className="graph-empty"><LoaderCircle className="spin" size={20} /><span>{graph?.status === "building" ? "Graph is still building" : "Dependency graph is not available yet"}</span></div>;
  if (!graph.nodes.length) return <div className="graph-empty"><Workflow size={22} /><span>No source files are available to display.</span></div>;
  return <div className="graph-canvas" ref={setContainer}>
    <Suspense fallback={<div className="graph-empty"><LoaderCircle className="spin" size={18} /><span>Loading graph renderer…</span></div>}>
      <ForceGraphCanvas data={data} width={size.width} height={size.height} changed={changed} affected={affected} />
    </Suspense>
    <div className="graph-legend"><span><i className="legend-pr" />Changed</span><span><i className="legend-affected" />Dependent</span><span><i className="legend-module" />Module</span>{graph.truncated && <span className="mono">Showing a high-impact sample</span>}</div>
  </div>;
}

function DashboardPage() {
  const params = new URLSearchParams(window.location.search);
  const requestedRepos = (params.get("repos") ?? "").split(",").filter(Boolean);
  const routeView = window.location.pathname.slice(1);
  const directViews = new Set(["graph", "contributors", "rules", "settings"]);
  const initialView = params.get("view") || (directViews.has(routeView) ? routeView : "queue");
  const [user, setUser] = useState<{ login: string; avatarUrl: string } | null>(null);
  const [repositories, setRepositories] = useState<Repository[]>([]);
  const [repoId, setRepoId] = useState("");
  const [pullRequests, setPullRequests] = useState<PullRequest[]>([]);
  const [counts, setCounts] = useState({ needsYou: 0, waitingOnAuthor: 0, stale: 0, draft: 0 });
  const [graph, setGraph] = useState<GraphData | null>(null);
  const [selectedNumber, setSelectedNumber] = useState<number | null>(null);
  const [group, setGroup] = useState("all");
  const [search, setSearch] = useState("");
  const [view, setView] = useState(initialView);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    Promise.all([api<{ user: { login: string; avatarUrl: string } }>("/api/auth/me"), api<{ repositories: Repository[] }>("/api/repositories")])
      .then(([me, result]) => {
        if (!active) return;
        setUser(me.user);
        const selectedRepos = result.repositories.filter((repo) => repo.selected);
        setRepositories(selectedRepos);
        const selected = selectedRepos.find((repo) => requestedRepos.includes(String(repo.id))) ?? selectedRepos[0];
        if (selected) setRepoId(String(selected.id));
        else setLoading(false);
      })
      .catch((reason: Error & { status?: number }) => { if (active) { if (reason.status === 401) window.location.assign("/sign-in"); else { setError(reason.message); setLoading(false); } } });
    return () => { active = false; };
  }, []);

  const loadRepository = async (id: string, showRefreshing = true) => {
    if (!id) return;
    if (showRefreshing) setRefreshing(true);
    setError("");
    try {
      const [queue, graphResult] = await Promise.all([
        api<{ pullRequests: PullRequest[]; counts: typeof counts; graph: { status: string } | null }>(`/api/repositories/${id}/pull-requests?group=all`),
        api<{ graph: GraphData }>(`/api/repositories/${id}/graph?limit=300`).catch(() => null),
      ]);
      setPullRequests(queue.pullRequests); setCounts(queue.counts); setGraph(graphResult?.graph ?? null);
      setSelectedNumber((current) => queue.pullRequests.some((pr) => pr.number === current) ? current : queue.pullRequests[0]?.number ?? null);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not load repository data."); }
    finally { if (showRefreshing) setRefreshing(false); setLoading(false); }
  };

  const refreshRepository = async () => {
    if (!repoId || refreshing) return;
    const id = repoId;
    setRefreshing(true);
    setError("");
    setGraph((current) => current ? { ...current, status: "building", errorMessage: "" } : current);
    try {
      const { jobId } = await api<{ jobId: string }>(`/api/repositories/${id}/refresh`, { method: "POST" });
      let completed = false;
      for (let attempt = 0; attempt < 180; attempt += 1) {
        const { job } = await api<{ job: Job }>(`/api/repositories/jobs/${jobId}`);
        if (job.status === "failed") throw new Error(job.errorMessage || "Graph generation failed.");
        if (job.status === "completed") { completed = true; break; }
        await new Promise((resolve) => window.setTimeout(resolve, 2_000));
      }
      if (!completed) throw new Error("Graph generation is taking longer than expected. Try refreshing again shortly.");
      await loadRepository(id, false);
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "Could not refresh repository data.";
      setError(message);
      if (repoId === id) await loadRepository(id, false);
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => { if (repoId) void loadRepository(repoId); }, [repoId]);

  const selectedPR = pullRequests.find((pr) => pr.number === selectedNumber) ?? null;
  const impactFiles = selectedPR ? [...new Set([...selectedPR.changedFiles, ...selectedPR.affectedFiles])] : [];
  const visiblePRs = pullRequests.filter((pr) => (group === "all" || pr.group === group) && `${pr.title} ${pr.author} #${pr.number}`.toLowerCase().includes(search.toLowerCase()));
  const navTo = (next: string) => { setView(next); const query = new URLSearchParams(window.location.search); query.set("view", next); window.history.replaceState(null, "", `/dashboard?${query}`); };
  const signOut = signOutFromMergeFlow;
  const groupLabel = (value: string) => ({ needs_you: "Needs you", waiting_on_author: "Waiting on author", stale: "Stale", draft: "Draft" }[value] ?? value);

  if (!loading && !repositories.length) return <main className="onboarding-page"><section className="state-card empty-repos"><Workflow size={24} /><h1>Choose a repository to start</h1><p>Connect an installation and select one or more repositories to build your review queue.</p><a className="button-primary product-button" href="/choose-repos">Choose repositories <ArrowRight size={16} /></a></section></main>;

  const pageTitle = ({ queue: "Review queue", graph: "Repository graph", contributors: "Contributors", rules: "Ranking rules", settings: "Settings" } as Record<string, string>)[view] ?? "Review queue";
  return <main className="dashboard-shell">
    <aside className="sidebar">
      <a className="product-brand" href="/"><span className="brand-mark"><GitFork size={18} /></span>MergeFlow</a>
      <label className="repo-select-wrap"><span className="sr-only">Selected repository</span><select value={repoId} onChange={(event) => setRepoId(event.target.value)} aria-label="Selected repository">{repositories.map((repo) => <option key={repo.id} value={repo.id}>{repo.fullName}</option>)}</select><ChevronDown size={15} /></label>
      <nav className="side-nav" aria-label="Main navigation">
        {[["queue","Queue",GitBranch],["graph","Graph",Workflow],["contributors","Contributors",GitFork],["rules","Rules",ArrowDownUp],["settings","Settings",ShieldCheck]].map(([key,label,Icon]) => <button key={String(key)} className={view===key?"active":""} onClick={() => navTo(String(key))}><Icon size={16} />{String(label)}</button>)}
      </nav>
      <div className="sidebar-bottom"><div className="account-row">{user?.avatarUrl ? <img src={user.avatarUrl} alt="" /> : <span className="account-initial">{user?.login?.[0]?.toUpperCase() ?? "M"}</span>}<span>{user?.login ?? "GitHub account"}</span></div><button className="sidebar-signout" onClick={signOut}><LogOut size={14} />Sign out</button></div>
    </aside>
    <section className="dashboard-main">
      <header className="dashboard-topbar"><label className="search-box global-search"><Search size={16} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search pull requests" aria-label="Search pull requests" /></label><div className="sync-meta"><span className={`sync-dot ${refreshing?"busy":""}`} />{graph?.generatedAt ? `Graph synced ${ageLabel(graph.generatedAt)} ago · ${graph.fileCount.toLocaleString()} files` : graph?.status === "building" || graph?.status === "queued" ? "Mapping repository graph" : "Graph not generated"}</div><button className="icon-button" aria-label="Refresh repository graph and pull requests" onClick={() => void refreshRepository()} disabled={refreshing}><RefreshCw size={16} className={refreshing?"spin":""} /></button></header>
      <div className="dashboard-content">
        {error && <div className="dashboard-alert" role="alert"><CircleAlert size={16} />{error}<button onClick={() => setError("")} aria-label="Dismiss"><X size={14} /></button></div>}
        <div className="page-heading"><div><p className="section-kicker">{repositories.find((repo) => String(repo.id)===repoId)?.fullName ?? "REPOSITORY"}</p><h1>{pageTitle}</h1><p className="muted-copy">{view === "queue" ? `${pullRequests.length} open pull requests, ordered by deterministic impact score.` : "Repository impact and review context from the selected GitHub installation."}</p></div><span className="read-only-pill">READ ONLY</span></div>
        {loading ? <div className="loading-card"><LoaderCircle className="spin" size={20} />Loading repository data…</div> : view === "queue" ? <>
          <div className="summary-stats"><div><strong>{pullRequests.length}</strong><span>Open PRs</span></div><div><strong>{counts.needsYou}</strong><span>Needs you</span></div><div><strong>{counts.waitingOnAuthor}</strong><span>Waiting on author</span></div><div><strong>{counts.stale}</strong><span>Stale</span></div><div><strong>{counts.draft}</strong><span>Draft</span></div></div>
          <div className="queue-toolbar"><div className="filter-pills">{[["all","All"],["needs_you","Needs you"],["waiting_on_author","Waiting on author"],["stale","Stale"],["draft","Draft"]].map(([id,label]) => <button key={id} className={group===id?"selected":""} onClick={() => setGroup(id)}>{label}</button>)}</div><span className="sort-label"><ArrowDownUp size={13} />Sorted by score</span></div>
          <div className="dashboard-columns"><section className="queue-column" aria-label="Ranked pull request queue">
            {visiblePRs.length ? <div className="pr-list">{visiblePRs.map((pr,index) => <button key={pr.number} className={`pr-row ${selectedNumber===pr.number?"chosen":""}`} onClick={() => setSelectedNumber(pr.number)}>
              <span className="pr-rank">{index+1}</span><span className="pr-summary"><strong>{pr.title}</strong><small><span>#{pr.number}</span><span>{pr.author}</span><span>{ageLabel(pr.createdAt)}</span></small><span className="pr-reason">{pr.reasons[0] || "No priority explanation available."}</span></span><span className="pr-row-meta"><span className={`status-badge ${pr.group}`}>{groupLabel(pr.group)}</span><small>{pr.changedFileCount} {pr.changedFileCount===1?"file":"files"} · {ageLabel(pr.createdAt)}</small></span>
            </button>)}</div> : <div className="state-card queue-empty"><CheckCircle2 size={24} /><h2>{search ? "No matching pull requests" : group === "all" ? "No open pull requests" : `No ${groupLabel(group).toLowerCase()} pull requests`}</h2><p>{search ? "Try another title, author, or pull request number." : "When this repository has open pull requests, they’ll appear here with their impact scores."}</p>{search && <button className="text-button" onClick={() => setSearch("")}>Clear search</button>}</div>}
          </section>
          <aside className="detail-column" aria-label="Selected pull request details">{selectedPR ? <>
            <div className="detail-top"><p className="mono detail-number">#{selectedPR.number} · opened {ageLabel(selectedPR.createdAt)} ago</p><span className="detail-author">{selectedPR.author}</span></div>
            <h2>{selectedPR.title}</h2><p className="branch-line mono">{selectedPR.headBranch} <ArrowRight size={12} /> {selectedPR.baseBranch}</p>
            <div className="detail-actions"><a className="button-primary product-button" href={selectedPR.url} target="_blank" rel="noreferrer">Open on GitHub <ArrowRight size={14} /></a><button className="button-secondary product-button" disabled={visiblePRs.length < 2} onClick={() => { const index = visiblePRs.findIndex((pr) => pr.number === selectedPR.number); const next = visiblePRs[index + 1] ?? visiblePRs[0]; if (next) setSelectedNumber(next.number); }}>Skip for now <ArrowRight size={14} /></button></div>
            <section className="detail-section"><h3>Why it ranks here</h3><ul className="reason-list">{selectedPR.reasons.map((reason,index)=><li key={index}>{reason}</li>)}</ul><div className="score-line"><span>Priority score</span><strong>{selectedPR.score}</strong></div></section>
            <section className="detail-section"><div className="section-heading-row"><h3>Impact graph</h3><span className="muted-copy">{selectedPR.changedFileCount} changed · {selectedPR.dependentCount} dependent</span></div>{!selectedPR.graphImpactComplete && <p className="warning-note"><CircleAlert size={14} />Graph impact is incomplete for this pull request.</p>}<GraphView graph={graph} selectedPR={selectedPR} /></section>
            <section className="detail-section file-section"><div className="section-heading-row"><h3>Affected files</h3><span className="muted-copy">{impactFiles.length} shown</span></div><ul className="file-list">{impactFiles.slice(0,12).map((path)=><li key={path} className={`mono ${selectedPR.changedFiles.includes(path) ? "changed-file" : ""}`}>{path}</li>)}{impactFiles.length>12&&<li className="muted-copy">and {impactFiles.length-12} more files</li>}</ul></section>
          </> : <div className="state-card detail-empty"><GitBranch size={22} /><h2>Select a pull request</h2><p>Choose a row to inspect its score signals, changed files, and dependency impact.</p></div>}</aside></div>
        </> : view === "graph" ? <div className="full-graph-panel"><div className="section-heading-row"><div><h2>Repository graph</h2><p className="muted-copy">{graph?.fileCount ?? 0} source files · {graph?.edgeCount ?? 0} import relationships</p></div><span className="graph-version">Schema {graph?.schemaVersion ?? "—"}</span></div><GraphView graph={graph} />{graph?.warningCount ? <p className="warning-note"><CircleAlert size={14} />{graph.warningCount} source files could not be read; graph impact may be incomplete.</p> : null}</div> : view === "contributors" ? <ContributorsView pullRequests={pullRequests} /> : view === "rules" ? <RulesView /> : <SettingsView user={user} signOut={signOut} />}
      </div>
    </section>
  </main>;
}

function ContributorsView({ pullRequests }: { pullRequests: PullRequest[] }) {
  const authors = [...new Set(pullRequests.map((pr) => pr.author))].sort();
  return <div className="table-panel"><div className="section-heading-row"><div><h2>Contributors</h2><p className="muted-copy">Open pull requests grouped by author.</p></div><span className="graph-version">{authors.length} contributors</span></div>{authors.length ? <div className="contributor-list">{authors.map((author)=>{const prs=pullRequests.filter((pr)=>pr.author===author);const firstTime=prs.some((pr)=>["FIRST_TIMER","FIRST_TIME_CONTRIBUTOR"].includes(pr.authorAssociation));return <div className="contributor-row" key={author}><span className="contributor-avatar">{author[0]?.toUpperCase()}</span><strong>{author}</strong><span className="visibility-pill">{firstTime?"First-time":"Contributor"}</span><span>{prs.length} open {prs.length===1?"PR":"PRs"}</span><span className="muted-copy">Last activity {ageLabel(prs.sort((a,b)=>Date.parse(b.updatedAt)-Date.parse(a.updatedAt))[0].updatedAt)} ago</span></div>;})}</div> : <div className="state-card"><GitFork size={20}/><p>No contributors to show until open pull requests are synced.</p></div>}</div>;
}

function RulesView() {
  return <div className="rules-view"><div className="rules-copy"><h2>Deterministic ranking</h2><p className="muted-copy">The backend sets the order. Each score uses repository data and fixed rules; no language model decides priority.</p>{[["Dependency impact","Changed files with more importers rank higher."],["Protected paths","Changes to auth, security, payments, and workflows receive a boost."],["Contributor history","First-time contributors get additional visibility."],["Change size","Very large diffs receive a modest size penalty."],["Review age","Longer waiting time increases priority; drafts stay in their own group."]].map(([title,description])=><article className="rule-row" key={title}><span><CheckCircle2 size={17}/></span><div><strong>{title}</strong><small>{description}</small></div></article>)}</div></div>;
}

function SettingsView({ user, signOut }: { user: { login: string; avatarUrl: string } | null; signOut: () => Promise<void> }) {
  return <div className="settings-view"><section className="table-panel"><h2>GitHub access</h2><p className="muted-copy">Connected as <strong>{user?.login ?? "GitHub account"}</strong>. MergeFlow uses read-only installation access.</p><div className="permission-row"><span>Repository metadata</span><span>Read</span></div><div className="permission-row"><span>Repository contents</span><span>Read</span></div><div className="permission-row"><span>Pull requests</span><span>Read</span></div><button className="button-secondary product-button" onClick={() => void signOut()}><LogOut size={15}/>Sign out of MergeFlow</button></section><section className="table-panel"><h2>Tracked repositories</h2><p className="muted-copy">Choose tracked repositories or grant the app access to another one.</p><div className="settings-actions"><a className="button-primary product-button" href="/choose-repos">Manage repositories <ArrowRight size={15}/></a><a className="button-secondary product-button" href={`${API}/api/auth/install/manage`} target="_blank" rel="noreferrer">Add repository access <ExternalLink size={15}/></a></div></section></div>;
}

export function ProductApp() {
  const path = window.location.pathname;
  useEffect(() => {
    const protectedRoutes = new Set(["/choose-repos", "/building", "/dashboard", "/graph", "/contributors", "/rules", "/settings"]);
    const revalidateRestoredPage = (event: PageTransitionEvent) => {
      if (!event.persisted || !protectedRoutes.has(window.location.pathname)) return;
      document.documentElement.style.visibility = "hidden";
      void fetch(`${API}/api/auth/me`, { credentials: "include", cache: "no-store" })
        .then((response) => {
          if (!response.ok) window.location.replace("/sign-in");
          else document.documentElement.style.visibility = "";
        })
        .catch(() => window.location.replace("/sign-in"));
    };
    window.addEventListener("pageshow", revalidateRestoredPage);
    return () => window.removeEventListener("pageshow", revalidateRestoredPage);
  }, []);
  if (path === "/sign-in") return <SignInPage />;
  if (path === "/choose-repos") return <ChooseRepositoriesPage />;
  if (path === "/building") return <BuildingPage />;
  if (path.startsWith("/dashboard") || path === "/graph" || path === "/contributors" || path === "/rules" || path === "/settings") return <DashboardPage />;
  return <SignInPage />;
}
