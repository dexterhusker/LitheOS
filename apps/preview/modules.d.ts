// Vite turns `import x from 'file?url'` into the address of the built file.
declare module '*?url' {
  const url: string;
  export default url;
}
