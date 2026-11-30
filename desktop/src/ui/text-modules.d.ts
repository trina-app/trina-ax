// CSS files imported as text (`with { type: 'text' }`, Bun's bundler): ui/terminal.ts takes xterm.js's styles this way
declare module '*.css' {
  const text: string
  export default text
}
