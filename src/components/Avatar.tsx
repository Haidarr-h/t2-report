const COLORS = ['#7a5af8', '#dd2590', '#1570ef', '#079455', '#dc6803', '#0e9384', '#6172f3', '#c11574'];

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return (parts.length > 1 ? parts[0][0] + parts[1][0] : parts[0][0]).toUpperCase();
}

function colorFor(name: string): string {
  let h = 0;
  for (const c of name.toLowerCase()) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return COLORS[h % COLORS.length];
}

export default function Avatar({ name, size = 28 }: { name: string; size?: number }) {
  return (
    <span className="avatar" style={{ width: size, height: size, fontSize: size * 0.4, background: name ? colorFor(name) : 'var(--border)' }} title={name}>
      {name ? initials(name) : '?'}
    </span>
  );
}
