/**
 * Escapes `<untrusted_user_input>` / `</untrusted_user_input>` tags inside user text
 * so untrusted content cannot break out of prompt data boundaries.
 */
export function escapeUntrustedDelimiters(value: string): string {
  return value.replace(/<\/?untrusted_user_input\b[^>]*>/gi, (tag) =>
    tag.replace(/</g, "&lt;").replace(/>/g, "&gt;"),
  );
}

/**
 * Wraps a user-supplied field in explicit untrusted-data XML delimiters.
 */
export function wrapUntrustedField(label: string, value: string): string {
  const safeLabel = label.replace(/"/g, "'");
  return `${label}:\n<untrusted_user_input field="${safeLabel}">\n${escapeUntrustedDelimiters(value.trim())}\n</untrusted_user_input>`;
}
