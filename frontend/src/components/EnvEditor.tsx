import { useMemo, useState } from "react";
import { EyeIcon } from "./SecretInput";

interface EnvEditorProps {
  value: string;
  onChange: (next: string) => void;
  disabled: boolean;
}

interface EnvEntry {
  key: string;
  val: string;
  lineIndex: number;
}

function parseEnvEntries(text: string): EnvEntry[] {
  const entries: EnvEntry[] = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) return;
    const eq = line.indexOf("=");
    if (eq <= 0) return;
    const key = line.slice(0, eq).trim();
    const val = line.slice(eq + 1);
    if (key) entries.push({ key, val, lineIndex: idx });
  });
  return entries;
}

function updateEnvLine(text: string, lineIndex: number, nextKey: string, nextVal: string): string {
  const lines = text.split(/\r?\n/);
  if (lineIndex >= 0 && lineIndex < lines.length) {
    lines[lineIndex] = `${nextKey}=${nextVal}`;
  }
  return lines.join("\n");
}

function removeEnvLine(text: string, lineIndex: number): string {
  const lines = text.split(/\r?\n/);
  lines.splice(lineIndex, 1);
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function appendEnvEntry(text: string, key: string, val: string): string {
  const cleanKey = key.trim().replace(/\s+/g, "_");
  if (!cleanKey) return text;
  const lines = text ? text.split(/\r?\n/) : [];
  const existingIdx = lines.findIndex((l) => {
    const t = l.trim();
    return !t.startsWith("#") && l.indexOf("=") > 0 && l.slice(0, l.indexOf("=")).trim() === cleanKey;
  });
  if (existingIdx >= 0) {
    lines[existingIdx] = `${cleanKey}=${val}`;
    return lines.join("\n");
  }
  const base = text.trimEnd();
  return base ? `${base}\n${cleanKey}=${val}` : `${cleanKey}=${val}`;
}

export function EnvEditor({ value, onChange, disabled }: EnvEditorProps) {
  const [mode, setMode] = useState<"kv" | "raw">("kv");
  const [filter, setFilter] = useState("");
  const [newKey, setNewKey] = useState("");
  const [newVal, setNewVal] = useState("");
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});

  const entries = useMemo(() => parseEnvEntries(value), [value]);
  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((e) => e.key.toLowerCase().includes(q));
  }, [entries, filter]);

  const handleAdd = () => {
    if (!newKey.trim()) return;
    onChange(appendEnvEntry(value, newKey, newVal));
    setNewKey("");
    setNewVal("");
  };

  if (disabled) {
    return (
      <div className="nd-notice-warn">
        <span>
          Environment variables (<code>.env</code>) are hidden for security. Unlock with your{" "}
          <strong>Root Token</strong> to view or edit secrets.
        </span>
      </div>
    );
  }

  return (
    <div className="env-editor">
      <div className="env-editor-bar">
        <div className="seg-group">
          <button
            type="button"
            className={`seg-btn ${mode === "kv" ? "seg-active" : ""}`}
            onClick={() => setMode("kv")}
          >
            Key-Value ({entries.length})
          </button>
          <button
            type="button"
            className={`seg-btn ${mode === "raw" ? "seg-active" : ""}`}
            onClick={() => setMode("raw")}
          >
            Raw .env
          </button>
        </div>
        {mode === "kv" && entries.length > 0 && (
          <input
            type="search"
            aria-label="Filter environment variables"
            className="input env-filter-input"
            placeholder="Filter keys..."
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        )}
      </div>

      {mode === "kv" ? (
        <div className="env-kv-wrap">
          <div className="env-kv-add">
            <input
              type="text"
              aria-label="New variable key"
              className="input mono"
              placeholder="KEY (e.g. API_KEY)"
              value={newKey}
              onChange={(e) => setNewKey(e.target.value)}
            />
            <input
              type="text"
              aria-label="New variable value"
              className="input mono"
              placeholder="Value"
              value={newVal}
              onChange={(e) => setNewVal(e.target.value)}
            />
            <button type="button" className="btn btn-secondary btn-sm" onClick={handleAdd}>
              + Add
            </button>
          </div>

          {filtered.length === 0 ? (
            <div className="state-box">
              {entries.length === 0
                ? "No environment variables defined yet. Add one above or switch to Raw .env to paste."
                : `No variables match "${filter}".`}
            </div>
          ) : (
            <div className="env-kv-list">
              {filtered.map((item) => {
                const isShown = Boolean(revealed[item.key]);
                return (
                  <div key={`${item.lineIndex}-${item.key}`} className="env-kv-row">
                    <span className="mono env-kv-key" title={item.key}>
                      {item.key}
                    </span>
                    <input
                      type={isShown ? "text" : "password"}
                      aria-label={`Value for ${item.key}`}
                      className="input mono env-kv-val"
                      value={item.val}
                      onChange={(e) =>
                        onChange(updateEnvLine(value, item.lineIndex, item.key, e.target.value))
                      }
                    />
                    <div className="env-kv-actions">
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm btn-with-icon"
                        aria-label={isShown ? `Hide ${item.key}` : `Show ${item.key}`}
                        aria-pressed={isShown}
                        onClick={() =>
                          setRevealed((prev) => ({ ...prev, [item.key]: !prev[item.key] }))
                        }
                      >
                        <EyeIcon visible={isShown} />
                        <span>{isShown ? "Hide" : "Show"}</span>
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={() => onChange(removeEnvLine(value, item.lineIndex))}
                      >
                        Del
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <textarea
          id="cfg-env"
          className="textarea mono"
          rows={10}
          placeholder={"APP_ENV=production\nAPP_DEBUG=false\nASSET_URL=/"}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </div>
  );
}
