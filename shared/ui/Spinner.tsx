/** Small activity indicator in the current text colour. */
export function Spinner({ size = 14 }: { size?: number }) {
  return (
    <span
      role="progressbar"
      className="inline-block shrink-0 rounded-full border-2 border-current border-r-transparent opacity-70"
      style={{ width: size, height: size, animation: 'lithe-spin 0.8s linear infinite' }}
    />
  );
}
