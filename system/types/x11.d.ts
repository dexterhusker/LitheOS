// node-x11 ships without TypeScript types; system/services/windowGuard.ts types what it uses.
declare module 'x11' {
  const x11: {
    createClient: {
      (cb: (err: unknown, display: any) => void): void;
      (options: { stream?: unknown; display?: string }, cb: (err: unknown, display: any) => void): void;
    };
  };
  export default x11;
}