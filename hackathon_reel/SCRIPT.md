# NecroQuery — Kiroween 2026 Hackathon Video Script (2:15)

- **Category:** Kiroween 2026 — **Frankenstein**
- **Live App:** https://necro-query.vercel.app
- **Target Runtime:** ~2 minutes 15 seconds (~325 words at ~145 WPM)
- **Format:** Works in both **16:9 Widescreen** (YouTube / Devpost) and **9:16 Vertical Reel** (Shorts / Reels / X)

---

## Full Spoken Script

### [0:00 – 0:18] Scene 1 — The 2 AM Crash Hook
> "It's two a.m. Production checkout just crashed. Your user records live inside a structured SQLite database... while the failure evidence is buried in unstructured Unix server logs. Two incompatible formats. Zero shared query layer. Until you stitch them back to life."

### [0:18 – 0:38] Scene 2 — Meet NecroQuery & Demo Mode
> "Meet **NecroQuery**—our Kiroween Frankenstein entry. It's a browser-based data time-machine wrapped in a nostalgic Windows 95 CRT terminal. With one click—or a drag-and-drop upload—NecroQuery mounts SQLite databases and raw dot-log files into an isolated, in-process DuckDB session."

### [0:38 – 1:02] Scene 3 — The Stitch Engine Under the Hood
> "Under the hood, `Log_Parser` turns unstructured log lines into a typed tabular view—preserving malformed lines as `UNPARSED` so nothing is ever lost. `DuckDB_Connector` attaches SQLite files read-only under clean namespaces like `store.users`, letting you run a single cross-source SQL `JOIN` across database rows and log events in milliseconds."

### [1:02 – 1:28] Scene 4 — Security Sandbox, Plain English & MCP
> "Every query passes through `Query_Sanitizer` first—blocking write keywords like `DROP`, `DELETE`, or `ATTACH`, rejecting path traversal tokens, and enforcing a 30-second timeout and 10,000-row cap inside an extension-locked in-memory DuckDB sandbox. Prefer plain English? `NL_Translator` converts natural language into editable `SELECT` previews—and exposes the pipeline over an MCP-compatible endpoint for AI agents."

### [1:28 – 1:50] Scene 5 — Autopsy Diff & Live Heartbeat Monitor
> "To pinpoint what changed between a healthy deploy and a crash, the **Autopsy Tool** diffs two session snapshots—surfacing schema mutations and flagging log error spikes above plus ten. Meanwhile, the **Heartbeat Monitor** streams query latency, stitched row counts, and parser health live over Django Channels WebSockets."

### [1:50 – 2:15] Scene 6 — Built with Kiro & Outro
> "NecroQuery was engineered with **Kiro** from spec to code: sixteen formal requirements, strict steering standards, a dedicated `sql-security-auditor` subagent, automated test hooks, and Hypothesis property-based tests proving log round-trip fidelity and 100% sanitizer coverage. NecroQuery: stitch dead logs and live databases back together—before your next 2 a.m. incident."

---

## How to Use `hackathon_reel/`
1. Open `hackathon_reel/index.html` in Chrome or Edge (no server or build step needed).
2. Pick **16:9 Demo** (for Devpost/YouTube) or **9:16 Reel** (for Shorts/Reels).
3. Click **▶ Play Reel** to preview the full 2:15 animated showcase with synced captions and retro synth SFX.
4. Click **⬇ Export Video (.webm)** to automatically record and download the complete animated video with audio directly from your browser.
