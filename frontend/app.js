"use strict";

const $ = (id) => document.getElementById(id);

let pollTimer = null;
let cachedGuests = {};
let cachedTables = {};

function getConfig() {
  const apiUrl = $("apiUrl").value.trim().replace(/\/+$/, "");
  const eventId = $("eventId").value.trim();
  const apiKey = $("apiKey").value;
  sessionStorage.setItem("ss_api_url", apiUrl);
  sessionStorage.setItem("ss_event_id", eventId);
  return { apiUrl, eventId, apiKey };
}

function setStatus(msg, isError = false, targetId = "statusMsg") {
  const el = $(targetId);
  el.textContent = msg;
  el.className = isError ? "status error" : "status";
}

async function apiFetch(path, options = {}) {
  const { apiUrl, apiKey } = getConfig();
  if (!apiUrl || !apiKey) {
    throw new Error("Enter API URL and API Key first.");
  }
  const headers = { "X-API-Key": apiKey, ...(options.headers || {}) };
  if (options.body && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }
  const res = await fetch(`${apiUrl}${path}`, { ...options, headers });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message || `HTTP ${res.status}`;
    throw new Error(msg);
  }
  return data;
}

function clearAndAppend(parent, el) {
  parent.innerHTML = "";
  if (el) parent.appendChild(el);
}

function makeCell(text) {
  const td = document.createElement("td");
  td.textContent = text;
  return td;
}

function makeBtn(label, cls, onClick) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = cls;
  b.textContent = label;
  b.addEventListener("click", onClick);
  return b;
}

async function loadGuests() {
  const { eventId } = getConfig();
  const data = await apiFetch(`/events/${encodeURIComponent(eventId)}/guests`);
  cachedGuests = {};
  const tbody = $("guestsTable").querySelector("tbody");
  tbody.innerHTML = "";
  for (const g of data.items || []) {
    cachedGuests[g.guest_id] = g;
    const tr = document.createElement("tr");
    const flags = [
      g.needs_warm ? "warm" : "",
      g.needs_wheelchair_space ? "wheelchair" : "",
      g.away_from_draught ? "no-draught" : "",
    ].filter(Boolean).join(", ");
    tr.append(
      makeCell(g.guest_id),
      makeCell(g.name),
      makeCell(g.household_id || "-"),
      makeCell(g.age_group),
      makeCell(flags || "-"),
      makeCell(g.rsvp_status)
    );
    const act = document.createElement("td");
    const nextRsvp = g.rsvp_status === "declined" ? "confirmed" : "declined";
    act.append(
      makeBtn(nextRsvp === "declined" ? "Decline" : "Confirm", "secondary", async () => {
        try {
          await apiFetch(
            `/events/${encodeURIComponent(eventId)}/guests/${encodeURIComponent(g.guest_id)}`,
            { method: "PATCH", body: JSON.stringify({ rsvp_status: nextRsvp }) }
          );
          await loadGuests();
        } catch (err) { setStatus(err.message, true); }
      }),
      document.createTextNode(" "),
      makeBtn("Delete", "danger", async () => {
        try {
          await apiFetch(
            `/events/${encodeURIComponent(eventId)}/guests/${encodeURIComponent(g.guest_id)}`,
            { method: "DELETE" }
          );
          await Promise.all([loadGuests(), loadConflicts()]);
        } catch (err) { setStatus(err.message, true); }
      })
    );
    tr.appendChild(act);
    tbody.appendChild(tr);
  }
}

async function loadTables() {
  const { eventId } = getConfig();
  const data = await apiFetch(`/events/${encodeURIComponent(eventId)}/tables`);
  cachedTables = {};
  const tbody = $("tablesTable").querySelector("tbody");
  tbody.innerHTML = "";
  for (const t of data.items || []) {
    cachedTables[t.table_id] = t;
    const tr = document.createElement("tr");
    const flags = [t.is_warm ? "warm" : "", t.near_draught ? "near-draught" : ""].filter(Boolean).join(", ");
    tr.append(
      makeCell(t.table_id),
      makeCell(t.name),
      makeCell(String(t.capacity)),
      makeCell(String(t.wheelchair_slots)),
      makeCell(flags || "-")
    );
    const act = document.createElement("td");
    act.appendChild(makeBtn("Delete", "danger", async () => {
      try {
        await apiFetch(
          `/events/${encodeURIComponent(eventId)}/tables/${encodeURIComponent(t.table_id)}`,
          { method: "DELETE" }
        );
        await loadTables();
      } catch (err) { setStatus(err.message, true); }
    }));
    tr.appendChild(act);
    tbody.appendChild(tr);
  }
}

async function loadConflicts() {
  const { eventId } = getConfig();
  const data = await apiFetch(`/events/${encodeURIComponent(eventId)}/conflicts`);
  const tbody = $("conflictsTable").querySelector("tbody");
  tbody.innerHTML = "";
  for (const c of data.items || []) {
    const tr = document.createElement("tr");
    tr.append(makeCell(c.type), makeCell(c.guest_a), makeCell(c.guest_b));
    const act = document.createElement("td");
    act.appendChild(makeBtn("Delete", "danger", async () => {
      try {
        await apiFetch(
          `/events/${encodeURIComponent(eventId)}/conflicts/${encodeURIComponent(c.guest_a)}/${encodeURIComponent(c.guest_b)}`,
          { method: "DELETE" }
        );
        await loadConflicts();
      } catch (err) { setStatus(err.message, true); }
    }));
    tr.appendChild(act);
    tbody.appendChild(tr);
  }
}

async function loadArrangement() {
  const { eventId } = getConfig();
  try {
    const arr = await apiFetch(`/events/${encodeURIComponent(eventId)}/arrangement`);
    renderArrangement(arr);
  } catch (err) {
    if (String(err.message).toLowerCase().includes("no arrangement")) {
      $("arrSummary").textContent = "No arrangement generated yet.";
      $("warningsBox").innerHTML = "";
      $("unseatedBox").innerHTML = "";
      $("seatingGrid").innerHTML = "";
      return;
    }
    throw err;
  }
}

function renderArrangement(arr) {
  const seatedCount = Object.keys(arr.assignments || {}).length;
  const unseated = arr.unseated || [];
  const violations = arr.violations || [];
  $("arrSummary").textContent =
    `Version ${arr.version} | Mode: ${arr.mode} | Score: ${arr.score} | Seated: ${seatedCount} | Unseated: ${unseated.length} | Violations: ${violations.length}`;

  if (violations.length > 0) {
    const box = document.createElement("div");
    box.className = "warning-list";
    const h = document.createElement("strong");
    h.textContent = "Warnings / Violations:";
    box.appendChild(h);
    const ul = document.createElement("ul");
    for (const v of violations) {
      const li = document.createElement("li");
      const reason = v.reason ? ` (${v.reason})` : "";
      const tbl = v.table_id ? ` @ ${v.table_id}` : "";
      li.textContent = `${v.type}${reason}: ${(v.guest_ids || []).join(", ")}${tbl}`;
      ul.appendChild(li);
    }
    box.appendChild(ul);
    clearAndAppend($("warningsBox"), box);
  } else {
    $("warningsBox").innerHTML = "";
  }

  if (unseated.length > 0) {
    const box = document.createElement("div");
    box.className = "unseated-list";
    box.textContent = `Unseated (${unseated.length}): ${unseated.map((id) => cachedGuests[id]?.name || id).join(", ")}`;
    clearAndAppend($("unseatedBox"), box);
  } else {
    $("unseatedBox").innerHTML = "";
  }

  const byTable = {};
  for (const [gid, tid] of Object.entries(arr.assignments || {})) {
    (byTable[tid] ||= []).push(gid);
  }
  const grid = $("seatingGrid");
  grid.innerHTML = "";
  for (const tid of Object.keys(byTable).sort()) {
    const t = cachedTables[tid];
    const card = document.createElement("div");
    card.className = "table-card";
    const title = document.createElement("strong");
    const capText = t ? ` (${byTable[tid].length}/${t.capacity}, wc ${t.wheelchair_slots})` : ` (${byTable[tid].length})`;
    title.textContent = `${t?.name || tid}${capText}`;
    card.appendChild(title);
    const ul = document.createElement("ul");
    for (const gid of byTable[tid].sort()) {
      const li = document.createElement("li");
      const g = cachedGuests[gid];
      const tag = g?.needs_wheelchair_space ? " [WC]" : "";
      li.textContent = `${g?.name || gid}${tag}`;
      ul.appendChild(li);
    }
    card.appendChild(ul);
    grid.appendChild(card);
  }
}

async function startOptimize(mode) {
  const { eventId } = getConfig();
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  try {
    setStatus(`Starting ${mode} optimization...`, false, "jobStatus");
    const accepted = await apiFetch(`/events/${encodeURIComponent(eventId)}/optimize`, {
      method: "POST",
      body: JSON.stringify({ mode }),
    });
    const jobId = accepted.job_id;
    setStatus(`Job ${jobId}: QUEUED`, false, "jobStatus");

    pollTimer = setInterval(async () => {
      try {
        const job = await apiFetch(`/jobs/${encodeURIComponent(jobId)}`);
        setStatus(`Job ${jobId}: ${job.status}${job.error ? " - " + job.error : ""}`, job.status === "FAILED", "jobStatus");
        if (job.status === "SUCCEEDED") {
          clearInterval(pollTimer); pollTimer = null;
          await loadArrangement();
        } else if (job.status === "FAILED") {
          clearInterval(pollTimer); pollTimer = null;
        }
      } catch (err) {
        clearInterval(pollTimer); pollTimer = null;
        setStatus(err.message, true, "jobStatus");
      }
    }, 1500);
  } catch (err) {
    setStatus(err.message, true, "jobStatus");
  }
}

async function loadAll() {
  const { eventId } = getConfig();
  if (!eventId) { setStatus("Enter an Event ID.", true); return; }
  try {
    setStatus("Loading event...");
    await Promise.all([loadGuests(), loadTables(), loadConflicts()]);
    await loadArrangement();
    setStatus(`Loaded event '${eventId}'.`);
  } catch (err) {
    setStatus(err.message, true);
  }
}

$("loadBtn").addEventListener("click", loadAll);
$("refreshArrBtn").addEventListener("click", () => loadArrangement().catch((e) => setStatus(e.message, true)));
$("optFullBtn").addEventListener("click", () => startOptimize("full"));
$("optMinBtn").addEventListener("click", () => startOptimize("minimal_change"));

$("guestForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const { eventId } = getConfig();
  try {
    await apiFetch(`/events/${encodeURIComponent(eventId)}/guests`, {
      method: "POST",
      body: JSON.stringify({
        name: $("gName").value.trim(),
        household_id: $("gHousehold").value.trim(),
        age_group: $("gAge").value,
        rsvp_status: $("gRsvp").value,
        needs_warm: $("gWarm").checked,
        needs_wheelchair_space: $("gWc").checked,
        away_from_draught: $("gDraught").checked,
      }),
    });
    e.target.reset();
    await loadGuests();
  } catch (err) { setStatus(err.message, true); }
});

$("tableForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const { eventId } = getConfig();
  try {
    await apiFetch(`/events/${encodeURIComponent(eventId)}/tables`, {
      method: "POST",
      body: JSON.stringify({
        name: $("tName").value.trim(),
        capacity: Number($("tCap").value),
        wheelchair_slots: Number($("tWc").value),
        is_warm: $("tWarm").checked,
        near_draught: $("tDraught").checked,
      }),
    });
    e.target.reset();
    $("tCap").value = "10";
    $("tWc").value = "0";
    await loadTables();
  } catch (err) { setStatus(err.message, true); }
});

$("conflictForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const { eventId } = getConfig();
  try {
    await apiFetch(`/events/${encodeURIComponent(eventId)}/conflicts`, {
      method: "POST",
      body: JSON.stringify({
        type: $("cType").value,
        guest_a: $("cGuestA").value.trim(),
        guest_b: $("cGuestB").value.trim(),
      }),
    });
    e.target.reset();
    await loadConflicts();
  } catch (err) { setStatus(err.message, true); }
});

$("apiUrl").value = sessionStorage.getItem("ss_api_url") || "http://127.0.0.1:8000";
$("eventId").value = sessionStorage.getItem("ss_event_id") || "winter-wedding-1";

