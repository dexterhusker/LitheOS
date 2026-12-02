/** On/off switch. The same control everywhere (popups, Settings). */
export function Toggle({
  checked,
  onChange,
  disabled = false,
  label,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  /** Accessible name (the visible label usually sits next to it). */
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-[22px] w-[38px] shrink-0 rounded-full transition-colors duration-200 disabled:opacity-40 ${
        checked ? 'bg-accent' : 'bg-control'
      }`}
    >
      <span
        className={`absolute top-[2px] h-[18px] w-[18px] rounded-full bg-knob shadow-knob transition-[left] duration-200 ${
          checked ? 'left-[18px]' : 'left-[2px]'
        }`}
      />
    </button>
  );
}
