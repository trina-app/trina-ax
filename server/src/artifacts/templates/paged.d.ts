// Paged.js's browser bundle imported as text (`with { type: 'text' }`): Bun inlines it into the release bundle, so the
// report template's print page (templates/d1.ts) needs no file of its own at run time.
declare module '*/pagedjs/dist/paged.polyfill.min.js' {
  const text: string
  export default text
}
