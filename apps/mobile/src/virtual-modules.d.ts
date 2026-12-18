/** Build brand's category tiles (see `vite.config.ts`): category key → bundled asset URL. */
declare module 'virtual:brand-category-images' {
  const images: Readonly<Record<string, string>>;
  export default images;
}
