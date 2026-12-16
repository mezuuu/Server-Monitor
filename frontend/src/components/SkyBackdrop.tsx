interface SkyBackdropProps {
  theme: "light" | "dark";
}

export function SkyBackdrop({ theme }: SkyBackdropProps) {
  const isNight = theme === "dark";

  return (
    <div className="sky-backdrop" aria-hidden="true">
      {isNight ? (
        <svg
          className="sky-backdrop-svg"
          viewBox="0 0 1440 900"
          preserveAspectRatio="xMidYMax slice"
        >
          {/* Night sky bands echoing the Night Mode switch */}
          <rect width="1440" height="900" fill="#181948" />
          <circle cx="1220" cy="150" r="680" fill="#232561" opacity="0.72" />
          <circle cx="1220" cy="150" r="460" fill="#323578" opacity="0.65" />
          <circle cx="1220" cy="150" r="260" fill="#494c93" opacity="0.55" />

          {/* Cratered Moon in upper right */}
          <circle cx="1220" cy="148" r="54" fill="#f3f4f8" opacity="0.92" />
          <circle cx="1202" cy="134" r="10" fill="#dcdfe9" />
          <circle cx="1234" cy="166" r="15" fill="#dcdfe9" />
          <circle cx="1244" cy="128" r="6" fill="#dcdfe9" />

          {/* Four-point stars & starfield */}
          <path d="M160 110l3 8 8 3-8 3-3 8-3-8-8-3 8-3z" fill="#ffffff" opacity="0.9" />
          <path d="M430 168l2.2 6 6 2.2-6 2.2-2.2 6-2.2-6-6-2.2 6-2.2z" fill="#ffffff" opacity="0.82" />
          <path d="M770 96l2.5 6.5 6.5 2.5-6.5 2.5-2.5 6.5-2.5-6.5-6.5-2.5 6.5-2.5z" fill="#ffffff" opacity="0.88" />
          <path d="M1010 210l2 5.2 5.2 2-5.2 2-2 5.2-2-5.2-5.2-2 5.2-2z" fill="#ffffff" opacity="0.78" />
          <circle cx="95" cy="195" r="2" fill="#ffffff" opacity="0.75" />
          <circle cx="290" cy="92" r="2.2" fill="#ffffff" opacity="0.7" />
          <circle cx="560" cy="128" r="1.8" fill="#ffffff" opacity="0.65" />
          <circle cx="640" cy="240" r="2" fill="#ffffff" opacity="0.6" />
          <circle cx="890" cy="155" r="2.3" fill="#ffffff" opacity="0.75" />
          <circle cx="1095" cy="95" r="1.8" fill="#ffffff" opacity="0.75" />
          <circle cx="1355" cy="245" r="2.2" fill="#ffffff" opacity="0.7" />

          {/* Floating upper-left & mid-sky evening clouds */}
          <path
            d="M80 285a26 26 0 0 1 48-10 34 34 0 0 1 62 2 28 28 0 0 1 46 22H76a16 16 0 0 1 4-14z"
            fill="#343778"
            opacity="0.72"
          />
          <path
            d="M940 315a24 24 0 0 1 44-8 30 30 0 0 1 56 2 24 24 0 0 1 38 20H936a14 14 0 0 1 4-14z"
            fill="#3f4288"
            opacity="0.65"
          />

          {/* Soft night clouds along lower horizon */}
          <path
            d="M0 720c60-28 140-26 196 10 58-42 152-36 206 10 48-24 114-14 148 22 62-36 164-28 216 18 54-26 130-18 168 18 58-34 148-30 202 10 56-34 146-32 204 4 38-20 74-18 100-4v152H0V720z"
            fill="#343778"
            opacity="0.78"
          />
          <path
            d="M0 764c78-22 162-12 220 20 56-30 144-22 194 14 54-24 128-14 166 18 68-30 162-22 216 14 58-22 132-12 174 18 64-28 158-22 214 12 62-26 154-20 256 12v94H0V764z"
            fill="#282a60"
            opacity="0.92"
          />

          {/* Rolling evening hillside */}
          <path d="M0 822q360-38 720-8t720-12v98H0z" fill="#14153c" />

          {/* Houses silhouette with warm lit golden windows along bottom skyline */}
          <g fill="#0e0f2e">
            {/* Left cluster */}
            <path d="M55 830l42-34 42 34v70H55z" />
            <rect x="74" y="844" width="14" height="16" rx="2" fill="#fbbf24" />
            <rect x="98" y="844" width="14" height="16" rx="2" fill="#f59e0b" />

            <path d="M158 838l54-38 54 38v62H158z" />
            <rect x="178" y="850" width="15" height="18" rx="2" fill="#fbbf24" />
            <rect x="204" y="850" width="15" height="18" rx="2" fill="#fbbf24" />
            <rect x="230" y="850" width="15" height="18" rx="2" fill="#f59e0b" />

            <path d="M292 842l38-30 38 30v58H292z" />
            <rect x="312" y="855" width="12" height="14" rx="2" fill="#fbbf24" />
            <rect x="336" y="855" width="12" height="14" rx="2" fill="#fbbf24" />

            {/* Mid cluster */}
            <path d="M520 834l50-36 50 36v66H520z" />
            <rect x="542" y="848" width="14" height="16" rx="2" fill="#fbbf24" />
            <rect x="568" y="848" width="14" height="16" rx="2" fill="#f59e0b" />
            <rect x="562" y="806" width="10" height="16" fill="#0e0f2e" />

            <path d="M645 842l38-28 38 28v58H645z" />
            <rect x="674" y="854" width="16" height="16" rx="2" fill="#fbbf24" />

            <path d="M775 832l58-40 58 40v68H775z" />
            <rect x="798" y="846" width="16" height="18" rx="2" fill="#fbbf24" />
            <rect x="824" y="846" width="16" height="18" rx="2" fill="#f59e0b" />
            <rect x="850" y="846" width="16" height="18" rx="2" fill="#fbbf24" />

            {/* Right cluster */}
            <path d="M1045 836l46-34 46 34v64h-92z" />
            <rect x="1068" y="850" width="14" height="16" rx="2" fill="#fbbf24" />
            <rect x="1096" y="850" width="14" height="16" rx="2" fill="#fbbf24" />

            <path d="M1165 828l54-38 54 38v72h-108z" />
            <rect x="1188" y="844" width="15" height="18" rx="2" fill="#f59e0b" />
            <rect x="1213" y="844" width="15" height="18" rx="2" fill="#fbbf24" />
            <rect x="1238" y="844" width="15" height="18" rx="2" fill="#fbbf24" />

            <path d="M1302 838l44-32 44 32v62h-88z" />
            <rect x="1325" y="852" width="14" height="16" rx="2" fill="#fbbf24" />
            <rect x="1352" y="852" width="14" height="16" rx="2" fill="#f59e0b" />
          </g>
        </svg>
      ) : (
        <svg
          className="sky-backdrop-svg"
          viewBox="0 0 1440 900"
          preserveAspectRatio="xMidYMax slice"
        >
          {/* Beautiful sunlit layered cerulean sky matching Day Mode switch */}
          <rect width="1440" height="900" fill="#59b9ef" />
          <circle cx="220" cy="145" r="760" fill="#77caf5" opacity="0.85" />
          <circle cx="220" cy="145" r="520" fill="#9bdbfa" opacity="0.85" />
          <circle cx="220" cy="145" r="300" fill="#c7ecfd" opacity="0.88" />

          {/* Bright Sun in upper left */}
          <circle cx="215" cy="142" r="58" fill="#f5df4d" />

          {/* Floating daytime clouds in upper & mid sky */}
          <path
            d="M460 155a28 28 0 0 1 52-10 36 36 0 0 1 66 2 28 28 0 0 1 48 22H456a16 16 0 0 1 4-14z"
            fill="#ffffff"
            opacity="0.88"
          />
          <path
            d="M1110 215a32 32 0 0 1 60-12 40 40 0 0 1 74 4 30 30 0 0 1 52 24h-192a18 18 0 0 1 6-16z"
            fill="#ffffff"
            opacity="0.92"
          />
          <path
            d="M90 420a26 26 0 0 1 48-10 34 34 0 0 1 62 2 26 26 0 0 1 44 22H86a16 16 0 0 1 4-14z"
            fill="#e6f5fd"
            opacity="0.85"
          />

          {/* Layered sunlit white & pale-blue horizon clouds */}
          <path
            d="M0 710c84-46 198-36 266 18 70-58 188-50 258 12 68-42 168-30 220 20 82-56 212-46 280 18 68-40 166-28 214 20 68-48 144-46 202-12v164H0V710z"
            fill="#d9f1fc"
          />
          <path
            d="M0 760c90-36 196-24 264 20 74-42 182-32 246 14 70-32 162-18 216 20 86-42 206-30 272 16 74-34 176-22 240 16 74-36 146-30 202-6v120H0V760z"
            fill="#ffffff"
          />
        </svg>
      )}
    </div>
  );
}
