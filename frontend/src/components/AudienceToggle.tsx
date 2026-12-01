import type { Audience } from "../config/content.config";

interface AudienceToggleProps {
  audience: Audience;
  onChange: (audience: Audience) => void;
}

export function AudienceToggle({ audience, onChange }: AudienceToggleProps) {
  return (
    <div className="audience-toggle ripple-target" role="group" aria-label="Choose your care experience" data-build="audience-toggle">
      <button
        type="button"
        className={audience === "patient" ? "is-active" : ""}
        aria-pressed={audience === "patient"}
        onClick={() => onChange("patient")}
      >
        I’m a Patient
      </button>
      <button
        type="button"
        className={audience === "doctor" ? "is-active" : ""}
        aria-pressed={audience === "doctor"}
        onClick={() => onChange("doctor")}
      >
        I’m a Doctor
      </button>
    </div>
  );
}
