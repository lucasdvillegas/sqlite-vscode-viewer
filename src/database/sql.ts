/** Entrecomilla un identificador SQLite de forma segura. */
export function quoteIdentifier(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}
