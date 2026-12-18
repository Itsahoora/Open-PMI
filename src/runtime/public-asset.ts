/** Resolve a file shipped from `public/` against Vite's deployment base. */
export function publicAsset(path: string): string {
  return `${import.meta.env.BASE_URL}${path.replace(/^\/+/, '')}`;
}
