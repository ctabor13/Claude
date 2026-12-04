// Bundled cover illustrations: maps cover key (the SVG's file name) -> asset URL.
// A recipe stores one of these as image "cover:<key>".

const modules = import.meta.glob('../assets/covers/*.svg', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>

export const covers: Record<string, string> = Object.fromEntries(
  Object.entries(modules).map(([path, url]) => [path.slice(path.lastIndexOf('/') + 1, -'.svg'.length), url]),
)

export function coverUrl(key: string): string | undefined {
  return covers[key]
}
