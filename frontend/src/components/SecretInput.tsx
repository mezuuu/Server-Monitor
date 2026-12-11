import { useState, type InputHTMLAttributes } from "react";

export function EyeIcon({ visible }: { visible: boolean }) {
  if (visible) {
    return (
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z" />
        <circle cx="12" cy="12" r="3" />
      </svg>
    );
  }
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M17.94 17.94A10.94 10.94 0 0 1 12 19c-6.5 0-10-7-10-7a20.6 20.6 0 0 1 5.06-5.94" />
      <path d="M9.9 4.24A10.94 10.94 0 0 1 12 5c6.5 0 10 7 10 7a20.7 20.7 0 0 1-3.17 4.49" />
      <path d="M14.12 14.12a3 3 0 1 1-4.24-4.24" />
      <line x1="2" y1="2" x2="22" y2="22" />
    </svg>
  );
}

interface SecretInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
  defaultVisible?: boolean;
  toggleLabel?: string;
}

export function SecretInput({
  className = "input",
  defaultVisible = false,
  toggleLabel = "secret",
  ...rest
}: SecretInputProps) {
  const [visible, setVisible] = useState(defaultVisible);

  return (
    <div className="secret-input-wrap">
      <input
        {...rest}
        type={visible ? "text" : "password"}
        className={`${className} secret-input-field`}
      />
      <button
        type="button"
        className="secret-eye-btn"
        aria-label={visible ? `Hide ${toggleLabel}` : `Show ${toggleLabel}`}
        aria-pressed={visible}
        title={visible ? `Hide ${toggleLabel}` : `Show ${toggleLabel}`}
        onClick={() => setVisible((v) => !v)}
      >
        <EyeIcon visible={visible} />
      </button>
    </div>
  );
}
