/**
 * export.js — CSV and rollback SQL export
 * ES2020+, no external libraries.
 */

export function escape_sql_string(value) {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return "'" + String(value).replace(/'/g, "''") + "'";
}

export function exportCSV(columns, rows, filename = 'necroquery_export.csv') {
  const esc = v => {
    const s = v === null || v === undefined ? '' : String(v);
    return (s.includes(',') || s.includes('"') || s.includes('\n'))
      ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const lines = [columns.map(esc).join(','), ...rows.map(r => r.map(esc).join(','))];
  const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  a.click();
  URL.revokeObjectURL(url);
}

export function exportRollbackSQL(columns, rows, tableName = 'exported_data', filename = 'necroquery_rollback.sql') {
  const colList = columns.map(c => `"${c}"`).join(', ');
  const stmts = rows.map(row => `INSERT INTO ${tableName} (${colList}) VALUES (${row.map(escape_sql_string).join(', ')});`);
  const blob = new Blob([stmts.join('\n')], { type: 'text/plain;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  a.click();
  URL.revokeObjectURL(url);
}

if (typeof window !== 'undefined') {
  window.NQ_exportCSV = exportCSV;
  window.NQ_exportSQL = exportRollbackSQL;
}
