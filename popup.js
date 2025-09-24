async function fetchStats() {
  return new Promise((res) => {
    chrome.runtime.sendMessage({ action: "getStats" }, (reply) => res(reply));
  });
}

function msToHMS(ms) {
  const s = Math.floor(ms/1000);
  const h = Math.floor(s/3600); const m = Math.floor((s%3600)/60); const sec = s%60;
  return `${h}h ${m}m ${sec}s`;
}

function buildCSV(rows) {
  const header = ["date","domain","url","title","start","end","durationMs"];
  const lines = [header.join(",")].concat(rows.map(r =>
    [r.date, `"${r.domain}"`, `"${r.url}"`, `"${r.title.replace(/"/g,'""')}"`, r.start, r.end, r.durationMs].join(",")
  ));
  return lines.join("\n");
}

document.addEventListener("DOMContentLoaded", async () => {
  const data = await fetchStats();
  const visits = data.visits || {};
  const todayKey = new Date().toISOString().slice(0,10);
  const todayVisits = visits[todayKey] || [];

  const totalMs = todayVisits.reduce((acc, v) => acc + (v.durationMs||0), 0);
  const summary = document.getElementById("summary");
  summary.innerHTML = `<div>Visits today: ${todayVisits.length}</div><div>Total time: ${msToHMS(totalMs)}</div>`;

  // Aggregate by domain
  const byDomain = {};
  todayVisits.forEach(v => {
    byDomain[v.domain] = (byDomain[v.domain] || 0) + (v.durationMs || 0);
  });
  const topSites = Object.entries(byDomain).sort((a,b)=>b[1]-a[1]).slice(0,5);
  const topDiv = document.getElementById("topSites");
  topDiv.innerHTML = "<h4>Top sites</h4>" + topSites.map(([d,ms]) => `<div class="site"><span>${d}</span><span>${msToHMS(ms)}</span></div>`).join("");

  document.getElementById("openOptions").addEventListener("click", () => chrome.runtime.openOptionsPage());
  document.getElementById("clear").addEventListener("click", async () => {
    // remove today's visits
    const visitsStorage = await new Promise(r => chrome.storage.local.get(["visits"], r));
    const visitsObj = visitsStorage.visits || {};
    delete visitsObj[todayKey];
    chrome.storage.local.set({ visits: visitsObj }, () => window.location.reload());
  });
  document.getElementById("export").addEventListener("click", async () => {
    // flatten all visits into rows with date
    const rows = [];
    for (const date in visits) {
      (visits[date] || []).forEach(v => rows.push({ date, ...v }));
    }
    const csv = buildCSV(rows);
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    chrome.downloads?.download ? chrome.downloads.download({ url, filename: "focuswatch_export.csv" }) : window.open(url);
  });
});
