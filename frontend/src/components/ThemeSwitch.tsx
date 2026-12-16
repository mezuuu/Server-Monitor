interface ThemeSwitchProps {
  theme: "light" | "dark";
  onToggle: () => void;
}

export function ThemeSwitch({ theme, onToggle }: ThemeSwitchProps) {
  const isNight = theme === "dark";

  return (
    <button
      type="button"
      role="switch"
      aria-checked={isNight}
      aria-label={isNight ? "Night Mode active, switch to Day Mode" : "Day Mode active, switch to Night Mode"}
      title={isNight ? "Night Mode (click for Day Mode)" : "Day Mode (click for Night Mode)"}
      className={`sky-switch ${isNight ? "is-night" : "is-day"}`}
      onClick={onToggle}
    >
      <span className="sky-switch-track" aria-hidden="true">
        {/* Layered sky gradient bands matching the Day/Night switch reference */}
        <svg viewBox="0 0 112 48" className="sky-switch-bg" preserveAspectRatio="xMidYMid slice">
          {isNight ? (
            <g>
              <rect width="112" height="48" fill="#1e1e5a" />
              <circle cx="88" cy="24" r="56" fill="#353672" />
              <circle cx="88" cy="24" r="42" fill="#52538a" />
              <circle cx="88" cy="24" r="29" fill="#8986ae" />
              {/* Four-point stars & dots */}
              <path d="M28 11l1.4 3.6L33 16l-3.6 1.4L28 21l-1.4-3.6L23 16l3.6-1.4z" fill="#ffffff" />
              <path d="M52 34l1.1 2.7 2.7 1.1-2.7 1.1L52 41.6l-1.1-2.7-2.7-1.1 2.7-1.1z" fill="#ffffff" />
              <circle cx="17" cy="20" r="1.2" fill="#ffffff" />
              <circle cx="42" cy="14" r="1.4" fill="#ffffff" />
              <circle cx="38" cy="36" r="1.3" fill="#ffffff" />
              <circle cx="57" cy="17" r="1.0" fill="#ffffff" opacity="0.85" />
            </g>
          ) : (
            <g>
              <rect width="112" height="48" fill="#46a8e8" />
              <circle cx="24" cy="24" r="56" fill="#67bcf0" />
              <circle cx="24" cy="24" r="42" fill="#8fd2f7" />
              <circle cx="24" cy="24" r="29" fill="#bce6fc" />
              {/* Fluffy clouds along lower-right edge */}
              <path
                d="M14 48a10 10 0 0 1 18-4 12 12 0 0 1 20-3 11 11 0 0 1 17-3 13 13 0 0 1 20-8 16 16 0 0 1 23-12v30H14z"
                fill="#dff3fd"
              />
              <path
                d="M20 48a9 9 0 0 1 16-3 11 11 0 0 1 19-2 10 10 0 0 1 16-3 12 12 0 0 1 19-6 14 14 0 0 1 22-8v22H20z"
                fill="#ffffff"
              />
            </g>
          )}
        </svg>

        {/* Thumb: Sun (Day) or Cratered Moon (Night) */}
        <span className="sky-switch-thumb">
          {isNight ? (
            <svg viewBox="0 0 36 36" className="sky-thumb-svg">
              <circle cx="18" cy="18" r="17" fill="#f3f4f8" />
              <circle cx="14" cy="14" r="3.4" fill="#d9dce6" />
              <circle cx="22" cy="23" r="5.2" fill="#d9dce6" />
              <circle cx="24" cy="13" r="2.2" fill="#d9dce6" />
            </svg>
          ) : (
            <svg viewBox="0 0 36 36" className="sky-thumb-svg">
              <circle cx="18" cy="18" r="17" fill="#f5df4d" />
            </svg>
          )}
        </span>
      </span>

      <span className="sky-switch-label">{isNight ? "Night Mode" : "Day Mode"}</span>
    </button>
  );
}
