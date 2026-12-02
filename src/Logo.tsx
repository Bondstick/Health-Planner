/** App logo for the top bar: square mark plus the "nofr" wordmark. `light` is for dark backgrounds. */
export function Logo({ light = false }: { light?: boolean }) {
  return (
    <span className="logo">
      <img src="/favicon.svg" alt="" className="logo-mark" />
      <img src={light ? "/logo-wordmark-white.svg" : "/logo-wordmark.svg"} alt="nofr" className="logo-word" />
    </span>
  );
}
