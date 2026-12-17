function icon(name) { return steerIcons[name] || ""; }

function focusControl(id) {
  const control = document.getElementById(id + "-trigger");
  if (control) control.focus({ preventScroll: true });
  else if (mode === "d") window.prototypeFocusId = id;
  else document.getElementById(id)?.focus({ preventScroll: true });
}

const layouts = {
  d: { name: "新版主方案", description: "结论摘要、分类概览和分页明细，沿着查看结果的顺序展开。" },
  a: { name: "纵向分区", description: "时间轴下方是测试 Case。分类统计和分页明细放在同一张卡片，点 Case 打开详情抽屉。" },
  b: { name: "阶段侧栏", description: "时间轴独立展开。下方左侧看 Case 分类统计，右侧看筛选后的分页明细。" },
  c: { name: "行内展开", description: "Case 分类统计常驻，时间轴按需展开。证据和日志在对应行下方展开。" },
};

const app = document.querySelector("#app");
const caseDialog = document.querySelector("#case-dialog");
const logDialog = document.querySelector("#log-dialog");
const params = new URLSearchParams(location.search);
const mode = Object.hasOwn(layouts, params.get("layout")) ? params.get("layout") : "";
const scenario = ["complete", "running", "history"].includes(params.get("run")) ? params.get("run") : "complete";
const running = scenario === "running";
const historical = scenario === "history";
function countCases(items) {
  const passed = items.filter(item => item.status === "passed").length;
  const failed = items.filter(item => item.status === "failed").length;
  return { total: items.length, passed, failed };
}

const totals = countCases(cases);
const countsByStage = new Map(stages.map(stage => [
  stage.id, countCases(cases.filter(item => item.stage === stage.id)),
]));
const state = { stage: "", status: "", query: "", page: 1, size: 10, selected: "" };

function link(layout, run = scenario) {
  return "?layout=" + layout + (run === "complete" ? "" : "&run=" + run);
}

function duration(seconds) {
  return (Math.floor(seconds / 60) ? Math.floor(seconds / 60) + "m " : "") + (seconds % 60).toString().padStart(2, "0") + "s";
}

function comparison() {
  return `<div class="compare">
    <div class="comparison-intro"><h1>验证运行详情</h1>
    <p>先看新版主方案；之前的三版保留供对照。</p></div>
    <div class="option-grid">${Object.entries(layouts).map(([key, layout]) => `
      <a class="option" href="${link(key)}">
        <div class="wireframe wire-${key}" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>
        <div class="option-body"><span class="option-label">方案 ${key.toUpperCase()}</span>
        <h2>${layout.name}</h2><p>${layout.description}</p><span class="option-link">打开原型 <span aria-hidden="true">→</span></span></div>
      </a>`).join("")}</div></div>`;
}

function heading() {
  if (mode === "d") return mainHeading();
  return `<nav class="preview-nav" aria-label="比较原型">
    <a href="./" class="back">← 三套布局</a>
    <div class="layout-links">${Object.entries(layouts).map(([key, layout]) =>
      `<a href="${link(key)}" ${mode === key ? 'aria-current="page"' : ""}>${key.toUpperCase()} · ${layout.name}</a>`).join("")}</div>
    <label class="scenario">示例状态
      <select id="scenario"><option value="complete">已结束 · 失败</option><option value="running">运行中</option><option value="history">历史记录</option></select>
    </label></nav>
<p class="run-context">持续验证 <span>/</span> bytestore-meta-daily <span>/</span> 运行记录</p>
    <header class="panel run-heading">
      <div class="section-head">
        <h1>运行详情</h1>
        <div class="metadata">
          <span class="tag ${running ? "active" : "failed"}">${running ? "运行中" : "失败"}</span>
          <span>全量验证</span><time datetime="2026-12-16T14:02:03+08:00">2026-12-16 14:02:03</time>
          <span>整轮耗时 ${running ? "08m 12s" : "23m 42s"}</span><span>手动触发</span><code>vrun_demo_032</code>
        </div>
      </div>
      <div class="run-commit">目标版本 <code>master@a31b9f2</code></div>
    </header>`;
}

function result() {
  if (mode === "d") return mainResult();
  return `<section class="finding" aria-labelledby="finding-title">
    <div class="finding-head">
      <span class="finding-symbol" aria-hidden="true">!</span>
      <div class="finding-main"><h2 id="finding-title">失败原因</h2><p>${diagnosis}</p></div>
      <button class="button" data-action="failures">查看 ${totals.failed} 个失败 Case ↓</button>
    </div>
    <details class="diagnosis" data-fold="diagnosis">
      <summary>AI 排障与证据</summary>
      <div class="fold-body">
        <p>SDK 日志显示 EOF 校验只发出一次请求。RPC 日志记录了 3000 ms 超时，当前证据只覆盖客户端侧，需对照服务端的切主时间。</p>
        <ul class="diagnosis-links">${cases.filter(item => item.reason).map(item =>
          `<li><button class="link-button" data-log="${item.id}">${item.name} · 日志 ↗</button></li>`).join("")}</ul>
      </div>
    </details>
  </section>`;
}

function caseCountRow(stageId, label, counts) {
  return `<tr class="${state.stage === stageId ? "active-category" : ""}">
    <th scope="row">${label}</th>
    ${[["", "执行", counts.total], ["passed", "通过", counts.passed], ["failed", "失败", counts.failed]]
      .map(([status, text, value]) => `<td>${value
        ? `<button class="count-button ${status}" data-stage="${stageId}" data-status="${status}"
          aria-label="${label}，${text} ${value} 条 Case" aria-pressed="${state.stage === stageId && state.status === status}">${value}</button>`
        : '<span class="muted">0</span>'}</td>`).join("")}
  </tr>`;
}

function caseOverview() {
  return `<section class="case-overview ${mode === "b" ? "panel" : ""}" aria-labelledby="case-overview-title">
    <h2 id="case-overview-title">Case 分类统计</h2>
    <table class="count-table">
      <thead><tr><th scope="col">测试分类</th><th scope="col">执行</th><th scope="col">通过</th><th scope="col">失败</th></tr></thead>
      <tbody>${stages.filter(stage => stage.methods).map(stage =>
        caseCountRow(stage.id, stage.name, countsByStage.get(stage.id))).join("")}</tbody>
      <tfoot>${caseCountRow("", "全部 Case", totals)}</tfoot>
    </table>
  </section>`;
}

function timeline() {
  if (historical) return '<section class="panel timeline"><div class="section-head"><h2>测试时间轴</h2></div><p class="timeline-body muted">历史报告未记录各阶段的起止时间。</p></section>';

  const total = stages.reduce((sum, stage) => sum + stage.seconds, 0);
  let offset = 0;
  const rows = stages.map(stage => {
    const startOffset = offset;
    offset += stage.seconds;
    const name = stage.methods
      ? `<span class="stage-name">${stage.name}</span>`
      : `<button class="stage-name stage-report-link" data-stage="${stage.id}" ${stage.id === "prepare" ? 'aria-haspopup="dialog"' : 'aria-controls="gate-fold"'}>${stage.name}</button>`;
    return `<li class="stage-item">
      ${name}
      <span class="stage-track" aria-hidden="true"><i style="left:${startOffset / total * 100}%;width:${stage.seconds / total * 100}%"></i></span>
      <span class="stage-time">${stage.start}–${stage.end} <strong>${duration(stage.seconds)}</strong></span>
    </li>`;
  }).join("");

  const contents = `<div class="timeline-body" id="timeline-body">
    <div class="timeline-labels"><span>执行阶段</span><span aria-hidden="true">${stages[0].start} <span>${stages.at(-1).end}</span></span><span>时间段 · 耗时（UTC+8）</span></div>
    <ol class="stage-list">${rows}</ol>
  </div>`;

  return mode === "c"
    ? `<details class="panel timeline" data-fold="timeline"><summary>测试时间轴</summary>${contents}</details>`
    : `<section class="panel timeline" aria-labelledby="timeline-title"><div class="section-head"><h2 id="timeline-title">测试时间轴</h2></div>${contents}</section>`;
}

function stageReport(stage) {
  return stage === "prepare"
    ? `<h3>环境准备通过</h3><p>已确认目标版本、两个测试池和两套 SDK 的可用性。</p>`
    : `<dl class="gate"><div><dt>Case 正确性</dt><dd class="red">未通过</dd></div><div><dt>进程与 ASAN 检查</dt><dd>通过</dd></div></dl>`;
}

function casePanel() {
  if (mode === "d") return mainCases();
  const stage = stages.find(entry => entry.id === state.stage);
  return `<section class="panel case-panel" id="case-panel" aria-labelledby="case-heading">
    <div class="section-head case-heading"><h2 id="case-heading">${mode === "b" && stage ? stage.name + " Case" : "测试 Case"}</h2></div>
    ${mode === "b" ? "" : caseOverview()}
    <div class="filters">
      <input type="search" id="query" placeholder="按 Case 名称搜索" aria-label="按 Case 名称搜索">
      <select id="status" aria-label="结果"><option value="">全部结果</option><option value="failed">失败</option><option value="passed">通过</option></select>
      ${mode === "b" ? "" : `<select id="stage-filter" aria-label="测试类型"><option value="">全部测试类型</option>${stages.filter(item => item.methods).map(item => `<option value="${item.id}">${item.name}</option>`).join("")}</select>`}
    </div>
    <div id="case-results"></div>
  </section>`;
}

function rowEvidence(item) {
  return `<div class="row-evidence" id="case-evidence-${item.id}">
    <div><h3>执行详情</h3><p>${stages.find(stage => stage.id === item.stage).name}${item.sdk ? " · SDK 版本 " + sdkVersion(item) : ""}</p>
    ${item.reason ? `<p class="red">${item.reason}</p>` : ""}</div>
    <div><h3>执行日志</h3><code>${item.logs}</code>
    <button class="link-button" data-log="${item.id}">打开日志 ↗</button></div>
  </div>`;
}

function sdkVersion(item) {
  return item.sdk === "SDK 1.5" ? "1.0.0.194" : "1.0.0.653";
}

function detail(item) {
  return `<header class="detail-header"><div><div class="eyebrow">${stages.find(stage => stage.id === item.stage).name}</div>
    <h2 id="detail-title">${item.name}</h2></div>
    <button class="icon-button" data-action="close-case" aria-label="关闭详情">${icon("X")}</button></header>
    <dl class="detail-data"><div><dt>结果</dt><dd><span class="tag ${item.status}">${item.reason ? "失败" : "通过"}</span></dd></div>
      <div><dt>${item.sdk ? "SDK" : "调用路径"}</dt><dd>${item.sdk ? item.sdk + " · " + sdkVersion(item) : item.protocol}</dd></div>
      <div><dt>测试池</dt><dd>${item.pool}</dd></div><div><dt>耗时</dt><dd>${item.duration}</dd></div>
    </dl>
    ${item.reason ? `<div class="case-reason"><strong>失败表现</strong><p>${item.reason}</p></div>` : ""}
    <div class="evidence"><h3>执行日志</h3><code>${item.logs}</code>
      <button class="button" data-log="${item.id}">打开日志 ${icon("ArrowUpRight")}</button></div>`;
}

function renderCases() {
  const host = document.querySelector("#case-results");
  if (!host) return;
  const query = state.query.trim().toLowerCase();
  const filtered = cases.filter(item =>
    (!state.stage || item.stage === state.stage) && (!state.status || item.status === state.status) &&
    (!query || item.name.toLowerCase().includes(query)));
  const pages = Math.max(1, Math.ceil(filtered.length / state.size));
  state.page = Math.min(state.page, pages);
  const start = (state.page - 1) * state.size;
  const visible = filtered.slice(start, start + state.size);
if (!visible.some(item => item.id === state.selected)) state.selected = "";
  host.innerHTML = `<div class="table-wrap"><table>
    <thead><tr><th scope="col">Case</th><th scope="col">执行维度</th><th scope="col">结果</th><th scope="col">耗时</th></tr></thead>
    <tbody>${visible.map(item => {
      const expanded = mode === "c" && item.id === state.selected;
      return `<tr class="${expanded ? "current-row" : ""}">
        <td><button class="case-link" data-case="${item.id}" ${mode === "c" ? `aria-expanded="${expanded}"` : 'aria-haspopup="dialog"'}>${mode === "c" ? `<span class="row-chevron" aria-hidden="true">${expanded ? "⌄" : "›"}</span>` : ""}${item.name}</button></td>
        <td><span class="dimension">${item.sdk || item.protocol}</span><span class="pool">${item.pool}</span>${mode === "d" && item.sdk ? `<small class="sdk-version">${sdkVersion(item)}</small>` : ""}</td>
        <td><span class="tag ${item.status}">${item.reason ? "失败" : "通过"}</span></td>
        <td class="duration">${item.duration}</td>
      </tr>${expanded ? `<tr class="evidence-row"><td colspan="4">${rowEvidence(item)}</td></tr>` : ""}`;
    }).join("") || '<tr><td class="empty" colspan="4">没有符合条件的 Case。 <button data-action="clear-filters" class="link-button">清除筛选</button></td></tr>'}</tbody>
  </table></div>

  <footer class="pager" aria-label="Case 分页">
    <span role="status">${filtered.length ? (start + 1) + "–" + Math.min(start + state.size, filtered.length) + " / " + filtered.length + " 条" : "0 条"}</span>
    <label>每页 <select id="page-size" aria-label="每页条数">${[10, 20, 50].map(size => `<option ${state.size === size ? "selected" : ""}>${size}</option>`).join("")}</select></label>
    <div class="page-buttons"><button class="icon-button" data-page="previous" aria-label="上一页" ${state.page === 1 ? "disabled" : ""}>${icon("ChevronLeft")}</button>
      <span>第 ${state.page} / ${pages} 页</span>
      <button class="icon-button" data-page="next" aria-label="下一页" ${state.page === pages ? "disabled" : ""}>${icon("ChevronRight")}</button></div>
  </footer>`;
}

function renderContent() {
  const open = new Set([...document.querySelectorAll("[data-fold][open]")].map(element => element.dataset.fold));
  const host = document.querySelector("#run-content");
  if (running) {
    host.innerHTML = '<section class="panel running"><div class="running-dot" aria-hidden="true"></div><div><h2>正在执行 SDK 端到端测试</h2><p>Guardian Agent 已启动 SDK 1.5 和 SDK 2.0 的并行验证。</p></div></section>';
    return;
  }
  const body = mode === "b"
    ? `<div class="phase-layout">${caseOverview()}${casePanel()}</div>`
    : casePanel();
  host.innerHTML = mode === "d" ? result() + mainGates() + body : result() + timeline() + body + `
    <details class="panel gate-fold" id="gate-fold" data-fold="gates"><summary>门禁判定 <span class="muted">1 项未通过</span></summary><div class="fold-body">${stageReport("oracle")}</div></details>`;
  for (const details of host.querySelectorAll("[data-fold]")) details.open = open.has(details.dataset.fold);

  const query = document.querySelector("#query");
  if (query) {
    query.value = state.query;
    document.querySelector("#status").value = state.status;
    const stageFilter = document.querySelector("#stage-filter");
    if (stageFilter) stageFilter.value = state.stage;
  }
  renderCases();
}

function showLog(item) {
  logDialog.innerHTML = `<header class="detail-header"><div><div class="eyebrow">示例日志</div><h2 id="log-title">${item.name}</h2></div>
    <button class="icon-button" data-action="close-log" aria-label="关闭日志">${icon("X")}</button></header>
    <code class="log-path">${item.logs}</code>
    <pre>${item.sdk || item.protocol}  pool=${item.pool}\nresult=${item.status}  elapsed=${item.duration}\n${item.reason || "验收断言通过"}</pre>`;
  logDialog.showModal();
}



if (!mode) {
  app.innerHTML = comparison();
} else {
  document.body.classList.toggle("refined", mode === "d");
  app.innerHTML = heading() + '<div id="run-content"></div>';
  document.querySelector("#scenario").value = scenario;
  renderContent();
}

document.addEventListener("click", event => {
  const button = event.target.closest("button");
  if (!button) return;


  if (button.hasAttribute("data-stage")) {
    const stage = stages.find(entry => entry.id === button.dataset.stage);
    if (stage && !stage.methods) {
      if (stage.id === "oracle") {
        const gates = document.getElementById("gate-fold");
        if (mode === "d") {
          gates.querySelector("h2").focus({ preventScroll: true });
          gates.scrollIntoView({ block: "center" });
        } else {
          gates.open = true;
          gates.querySelector("summary").focus();
        }
        return;
      }
      caseDialog.innerHTML = `<header class="detail-header"><h2 id="detail-title">${stage.name}</h2><button class="icon-button" data-action="close-case" aria-label="关闭阶段结果">${icon("X")}</button></header>${stageReport(stage.id)}`;
      caseDialog.showModal();
      return;
    }
    state.stage = button.dataset.stage;
    state.page = 1;
    state.status = button.dataset.status ?? "";
    state.query = "";
    renderContent();
    if (mode === "b" && !window.matchMedia("(max-width: 720px)").matches) {
      document.querySelector(`[data-stage="${state.stage}"][data-status="${state.status}"]`)?.focus();
    } else {
      focusControl("status");
      document.querySelector("#case-panel").scrollIntoView({ block: "nearest" });
    }
    return;
  }
  if (button.dataset.page) {
    state.page += button.dataset.page === "next" ? 1 : -1;
    renderCases();
    const pagerButton = document.querySelector(`[data-page="${button.dataset.page}"]:not(:disabled)`) || document.querySelector("[data-page]:not(:disabled)");
    pagerButton?.focus();
  }
  if (button.dataset.case) {
const item = cases.find(entry => entry.id === button.dataset.case);
    if (mode === "c") {
      state.selected = state.selected === item.id ? "" : item.id;
      renderCases();
      document.querySelector(`[data-case="${item.id}"]`).focus();
    } else {
      caseDialog.innerHTML = detail(item);
      caseDialog.showModal();
    }
  }

  if (button.dataset.log) showLog(cases.find(item => item.id === button.dataset.log));
  switch (button.dataset.action) {
    case "failures":
        state.status = "failed";
      state.query = "";
      state.stage = "";
      state.page = 1;
      renderContent();

      focusControl("status");
      document.querySelector("#case-panel").scrollIntoView({ block: "nearest" });
      break;
    case "clear-filters":
      if (mode !== "b") state.stage = "";
      state.status = "";
      state.query = "";
      state.page = 1;
      renderContent();
      document.querySelector("#query").focus();
      break;
    case "close-case": caseDialog.close(); break;
    case "close-log": logDialog.close(); break;
  }
});

document.addEventListener("input", event => {
  if (event.target.id !== "query") return;
  state.query = event.target.value;
  state.page = 1;
  renderCases();
});

document.addEventListener("change", event => {
  const { id, value } = event.target;
  if (id === "scenario") location.href = link(mode, value);
  const field = { status: "status", "page-size": "size", "stage-filter": "stage" }[id];
  if (!field) return;
  state[field] = id === "page-size" ? Number(value) : value;
  state.page = 1;
  if (id === "page-size") {
    renderCases();
  } else {
    renderContent();
  }
  focusControl(id);
});

function mainHeading() {
  return `<nav class="preview-nav" aria-label="原型预览"><a class="back" href="./">${icon("ArrowLeft")} 原型对比</a><span>新版主方案</span>
    <label class="scenario">示例状态 <select id="scenario"><option value="complete">已结束 · 失败</option><option value="running">运行中</option><option value="history">历史记录</option></select></label></nav>
    <div class="run-context">持续验证 <span>/</span> bytestore-meta-daily <span>/</span> 运行记录</div>
    <header class="main-heading"><div><div class="title-line"><h1>运行详情</h1><span class="tag ${running ? "active" : "failed"}">${running ? "运行中" : "失败"}</span></div>
      <p class="metadata"><code>vrun_demo_032</code><span>2026-12-16 14:02:03</span><span>手动触发 · 全量验证</span></p></div>
    <dl class="heading-facts"><div><dt>目标版本</dt><dd><code>master@a31b9f2</code></dd></div><div><dt>整轮耗时</dt><dd>${running ? "08m 12s" : "23m 42s"}</dd></div></dl></header>`;
}

function mainResult() {
  return `<section class="main-finding" aria-labelledby="finding-title">
    <div class="finding-heading"><span class="finding-symbol" aria-hidden="true">${icon("CircleAlert")}</span><h2 id="finding-title">本轮有 2 个问题需要关注</h2><button class="button" data-action="failures">${icon("ArrowDown")} 定位失败 Case</button></div>
    <div class="issue-lines">
      <div><span class="issue-type">SDK 端到端</span><p>空 Blob 校验漏传恢复预算，首次读取失败即结束。</p><span class="confidence">已定位 · 测试框架</span></div>
      <div><span class="issue-type">Meta RPC 语义</span><p>SetXattr 在 3 秒内未恢复，需结合 MS2 切主日志确认。</p><span class="confidence">待确认 · 服务端证据</span></div>
    </div>
    <details data-fold="diagnosis" class="main-diagnosis"><summary>AI 排障依据与日志</summary><div class="fold-body"><p>SDK 日志显示 EOF 校验只发出一次请求；RPC 日志记录了 3000 ms 超时。后者尚缺服务端切主时间的对应证据。</p>
      <ul class="diagnosis-links">${cases.filter(item => item.reason).map(item => `<li><button class="link-button" data-log="${item.id}">${item.name} · 查看日志 ↗</button></li>`).join("")}</ul></div></details>
  </section>`;
}

function categoryTile(stage) {
  const counts = countsByStage.get(stage.id);
  return `<div class="category-tile ${state.stage === stage.id ? "selected" : ""}">
    <button class="category-main" data-stage="${stage.id}" data-status="" aria-pressed="${state.stage === stage.id && !state.status}" aria-label="${stage.name}，执行 ${counts.total} 条 Case">
      <span class="category-name">${stage.name}<small>${stage.id === "sdk" ? "SDK 1.5 / SDK 2.0 · 双池验证" : "MS2 直连 / 代理转发 · 双池验证"}</small></span><span class="category-number">${counts.total}<small>Case</small></span></button>
    <div class="category-outcomes">${[["passed", "通过", counts.passed], ["failed", "失败", counts.failed]].map(([status,label,count]) => `<button class="outcome ${status}" data-stage="${stage.id}" data-status="${status}" aria-pressed="${state.stage === stage.id && state.status === status}" aria-label="${stage.name}，${label} ${count} 条 Case"><span class="outcome-dot" aria-hidden="true"></span>${label}<strong>${count}</strong></button>`).join("")}</div>
  </div>`;
}

function mainCases() {
  return `<section class="panel main-tests" id="case-panel" aria-labelledby="case-heading">
    <div class="main-tests-heading"><h2 id="case-heading">测试执行</h2><span class="total-summary">${totals.total} Case <i>·</i> ${totals.passed} 通过 <i>·</i> <span class="red">${totals.failed} 失败</span></span></div>
    <div class="category-grid">${stages.filter(stage => stage.methods).map(categoryTile).join("")}</div>
    <div class="execution-timeline">${timeline()}</div>
    <div class="list-heading"><h3>Case 明细</h3><button class="button ghost" data-action="clear-filters">查看全部 Case</button></div>
    <div class="filters"><input type="search" id="query" placeholder="搜索 Case 名称" aria-label="按 Case 名称搜索">
      <select id="stage-filter" aria-label="测试类型"><option value="">全部测试类型</option>${stages.filter(stage=>stage.methods).map(stage=>`<option value="${stage.id}">${stage.name}</option>`).join("")}</select>
      <select id="status" aria-label="结果"><option value="">全部结果</option><option value="failed">失败</option><option value="passed">通过</option></select></div>
    <div id="case-results"></div></section>`;
}

function mainGates() {
  return `<section class="panel main-gates" id="gate-fold" aria-labelledby="gate-heading">
    <div class="gate-heading"><h2 id="gate-heading" tabindex="-1">${icon("ShieldCheck")} 门禁判定</h2><span class="muted">2 项检查 · 1 项未通过</span></div>
    <div class="gate-checks">
      <details class="gate-check failed" data-fold="correctness">
        <summary><span>Case 正确性</span><span class="tag failed">未通过</span></summary>
        <div class="gate-evidence"><p>要求所有 Case 通过；本轮 ${totals.total} 条中有 ${totals.failed} 条失败。</p><button class="link-button" data-action="failures">查看失败 Case ↓</button></div>
      </details>
      <details class="gate-check passed" data-fold="infra">
        <summary><span>进程与 ASAN 检查</span><span class="tag passed">通过</span></summary>
        <div class="gate-evidence"><p>本轮示例报告未发现进程崩溃或 ASAN 异常。</p></div>
      </details>
    </div>
  </section>`;
}

for (const dialog of [caseDialog, logDialog]) {
  let backdropPress = false;
  dialog.addEventListener("pointerdown", event => {
    const rect = dialog.getBoundingClientRect();
    backdropPress = event.target === dialog && (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom);
  });
  dialog.addEventListener("click", event => {
    if (backdropPress && event.target === dialog) dialog.close();
    backdropPress = false;
  });
}
