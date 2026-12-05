import { useId } from 'react';

// Original illustrations for each Wellness Resources category (no stock images,
// nothing to license). Each scene has its own palette and subject.
function Sky({ id, from, to }) {
  return (
    <>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={from} />
          <stop offset="1" stopColor={to} />
        </linearGradient>
      </defs>
      <rect width="320" height="180" fill={`url(#${id})`} />
    </>
  );
}

const SCENES = {
  // Sunrise, a warm cup and a small plant
  'self-care': (g) => (
    <>
      <Sky id={g} from="#FFE3C4" to="#FFF6EC" />
      <circle cx="232" cy="78" r="34" fill="#FFC27A" opacity=".85" />
      <circle cx="232" cy="78" r="50" fill="#FFC27A" opacity=".18" />
      <path d="M0 132 C60 108 120 116 170 128 S280 112 320 120 V180 H0Z" fill="#F6C9A0" />
      <path d="M0 150 C80 134 160 146 220 150 S300 140 320 144 V180 H0Z" fill="#EFAE7D" />
      <rect x="84" y="104" width="46" height="40" rx="8" fill="#FFFFFF" />
      <path d="M130 114 q16 0 16 12 t-16 12" fill="none" stroke="#FFFFFF" strokeWidth="6" />
      <rect x="84" y="104" width="46" height="9" rx="4" fill="#C2702E" opacity=".25" />
      <path d="M98 96 q-6 -10 0 -18 M110 96 q-6 -10 0 -18" fill="none" stroke="#C2702E" strokeWidth="2.5" strokeLinecap="round" opacity=".5" />
      <rect x="176" y="122" width="30" height="24" rx="5" fill="#C2702E" />
      <path d="M191 122 V100" stroke="#4E8A2E" strokeWidth="3" strokeLinecap="round" />
      <path d="M191 108 C178 106 172 96 174 88 C185 89 191 98 191 108Z" fill="#7DB65A" />
      <path d="M191 104 C202 101 208 92 207 84 C197 85 191 93 191 104Z" fill="#A6D184" />
    </>
  ),
  // Breathing rings and calm waves
  'coping-skills': (g) => (
    <>
      <Sky id={g} from="#CFEFE6" to="#F1FBF8" />
      {[70, 52, 36, 22].map((r, i) => (
        <circle key={r} cx="160" cy="84" r={r} fill="none" stroke="#1F7A6B" strokeWidth="2" opacity={0.15 + i * 0.15} />
      ))}
      <circle cx="160" cy="84" r="14" fill="#1F7A6B" opacity=".8" />
      <path d="M0 140 q40 -14 80 0 t80 0 t80 0 t80 0 V180 H0Z" fill="#9ED9C8" />
      <path d="M0 154 q40 -12 80 0 t80 0 t80 0 t80 0 V180 H0Z" fill="#6CC2AB" />
      <path d="M38 62 C30 48 38 34 52 30 C56 44 50 58 38 62Z" fill="#4FA98F" />
      <path d="M270 52 C262 40 268 28 280 24 C285 36 280 48 270 52Z" fill="#4FA98F" opacity=".7" />
    </>
  ),
  // A head in profile with ideas growing
  understanding: (g) => (
    <>
      <Sky id={g} from="#DCDAF7" to="#F5F4FD" />
      <circle cx="60" cy="40" r="5" fill="#5B57B8" opacity=".25" />
      <circle cx="270" cy="34" r="8" fill="#5B57B8" opacity=".18" />
      <circle cx="250" cy="140" r="5" fill="#5B57B8" opacity=".25" />
      <path d="M128 168 V140 C104 134 96 114 100 96 C104 70 126 52 152 52 C182 52 204 74 204 102 C204 112 210 118 214 126 C216 130 212 134 206 134 H202 V150 C202 158 196 162 188 162 H176 V168Z" fill="#8F8BDB" />
      <circle cx="156" cy="98" r="22" fill="#FFFFFF" opacity=".9" />
      <path d="M156 116 V96" stroke="#5B57B8" strokeWidth="3" strokeLinecap="round" />
      <path d="M156 104 C146 102 141 94 142 87 C151 88 156 95 156 104Z" fill="#7DB65A" />
      <path d="M156 99 C165 97 170 90 169 83 C161 84 156 90 156 99Z" fill="#A6D184" />
      <path d="M214 66 l10 -10 M222 82 h14 M210 50 l4 -14" stroke="#F4C76A" strokeWidth="3" strokeLinecap="round" />
    </>
  ),
  // An open book with stars and a rising heart
  'stories-of-hope': (g) => (
    <>
      <Sky id={g} from="#FAD5E1" to="#FFF3F7" />
      <path d="M58 46 l3 7 7 1 -5 5 1 7 -6 -3 -6 3 1 -7 -5 -5 7 -1Z" fill="#F4C76A" />
      <path d="M262 32 l2 5 5 1 -4 3 1 5 -4 -2 -4 2 1 -5 -4 -3 5 -1Z" fill="#F4C76A" />
      <path d="M244 84 l2 4 4 1 -3 3 1 4 -4 -2 -4 2 1 -4 -3 -3 4 -1Z" fill="#F4C76A" opacity=".8" />
      <path d="M160 36 C150 22 128 30 136 48 C142 60 160 68 160 68 C160 68 178 60 184 48 C192 30 170 22 160 36Z" fill="#E86C92" />
      <path d="M68 150 C100 134 136 136 160 148 C184 136 220 134 252 150 V96 C220 82 184 84 160 96 C136 84 100 82 68 96Z" fill="#FFFFFF" />
      <path d="M160 96 V148" stroke="#B44D72" strokeWidth="2" opacity=".4" />
      <path d="M84 106 C104 98 128 98 146 106 M84 118 C104 110 128 110 146 118 M174 106 C192 98 216 98 236 106 M174 118 C192 110 216 110 236 118" stroke="#B44D72" strokeWidth="2" opacity=".25" fill="none" />
      <path d="M0 166 H320 V180 H0Z" fill="#F3B3C6" />
    </>
  ),
  // Two people side by side with a heart
  'family-friends': (g) => (
    <>
      <Sky id={g} from="#FFD9CC" to="#FFF4EF" />
      <circle cx="58" cy="44" r="26" fill="#FFFFFF" opacity=".5" />
      <circle cx="122" cy="76" r="20" fill="#C4513A" />
      <path d="M86 170 C86 128 102 104 122 104 C142 104 158 128 158 170Z" fill="#E07A5F" />
      <circle cx="198" cy="82" r="18" fill="#3D6E8F" />
      <path d="M164 170 C164 132 180 110 198 110 C216 110 232 132 232 170Z" fill="#6A9BB8" />
      <path d="M150 140 C158 132 166 132 174 140" stroke="#FFFFFF" strokeWidth="6" strokeLinecap="round" fill="none" />
      <path d="M160 40 C154 32 142 36 146 46 C149 53 160 58 160 58 C160 58 171 53 174 46 C178 36 166 32 160 40Z" fill="#E86C92" />
      <path d="M0 168 H320 V180 H0Z" fill="#F5B9A6" />
    </>
  ),
  // A map with a path leading to a pin
  'find-support': (g) => (
    <>
      <Sky id={g} from="#CFE3F5" to="#F2F8FD" />
      <path d="M40 60 L110 40 L190 62 L280 42 V150 L190 170 L110 148 L40 168Z" fill="#FFFFFF" />
      <path d="M110 40 V148 M190 62 V170" stroke="#2F6FA8" strokeWidth="1.5" opacity=".2" />
      <path d="M40 120 C70 110 90 130 120 118 S170 96 200 110 S250 120 270 98" fill="none" stroke="#9ED9C8" strokeWidth="10" opacity=".7" />
      <path d="M62 150 C90 140 110 120 140 122 S190 104 214 86" fill="none" stroke="#2F6FA8" strokeWidth="3" strokeDasharray="6 7" strokeLinecap="round" />
      <path d="M214 40 C198 40 188 52 188 66 C188 86 214 108 214 108 C214 108 240 86 240 66 C240 52 230 40 214 40Z" fill="#E86C5C" />
      <circle cx="214" cy="65" r="9" fill="#FFFFFF" />
      <circle cx="62" cy="150" r="7" fill="#2F6FA8" />
    </>
  ),
  // Bunting, a tree and a small crowd
  community: (g) => (
    <>
      <Sky id={g} from="#DDEFCF" to="#F6FBF1" />
      <path d="M10 30 Q160 70 310 30" fill="none" stroke="#4E8A2E" strokeWidth="1.5" opacity=".5" />
      {[[36, '#F4C76A'], [76, '#E86C92'], [118, '#6CC2AB'], [160, '#8F8BDB'], [202, '#F4C76A'], [244, '#E86C92'], [284, '#6CC2AB']].map(([x, c]) => {
        const y = 30 + 40 * (1 - ((x - 160) / 150) ** 2) * 0.5;
        return <path key={x} d={`M${x - 9} ${y} L${x + 9} ${y} L${x} ${y + 18}Z`} fill={c} />;
      })}
      <circle cx="262" cy="102" r="30" fill="#7DB65A" />
      <rect x="258" y="122" width="8" height="34" rx="3" fill="#8B5E3C" />
      {[[70, '#2F5D50', '#4E8A2E'], [108, '#C4513A', '#E07A5F'], [146, '#3D6E8F', '#6A9BB8'], [184, '#5B57B8', '#8F8BDB'], [222, '#B44D72', '#E86C92']].map(([x, h, b]) => (
        <g key={x}>
          <circle cx={x} cy="116" r="11" fill={h} />
          <path d={`M${x - 17} 170 C${x - 17} 144 ${x - 8} 130 ${x} 130 C${x + 8} 130 ${x + 17} 144 ${x + 17} 170Z`} fill={b} />
        </g>
      ))}
      <path d="M0 166 H320 V180 H0Z" fill="#B9DCA0" />
    </>
  ),
  // A screen with a play button, sound waves and headphones
  'videos-audio': (g) => (
    <>
      <Sky id={g} from="#D3D8F2" to="#F3F5FC" />
      <rect x="70" y="40" width="140" height="94" rx="12" fill="#3E4C8F" />
      <rect x="78" y="48" width="124" height="78" rx="7" fill="#5C6BB5" />
      <circle cx="140" cy="87" r="20" fill="#FFFFFF" />
      <path d="M134 76 L151 87 L134 98Z" fill="#3E4C8F" />
      <rect x="120" y="134" width="40" height="10" fill="#3E4C8F" />
      <rect x="104" y="144" width="72" height="6" rx="3" fill="#3E4C8F" />
      <path d="M232 70 q12 17 0 34 M246 60 q20 27 0 54 M260 52 q28 35 0 70" fill="none" stroke="#E86C92" strokeWidth="3.5" strokeLinecap="round" />
      <path d="M30 120 C30 96 46 82 60 82 C74 82 90 96 90 120" fill="none" stroke="#3E4C8F" strokeWidth="5" opacity=".45" />
      <rect x="24" y="116" width="14" height="24" rx="5" fill="#8F8BDB" />
      <rect x="82" y="116" width="14" height="24" rx="5" fill="#8F8BDB" />
    </>
  ),
};

function CategoryArt({ slug, className = '' }) {
  const id = `ou-art-${useId().replace(/:/g, '')}`;
  const scene = SCENES[slug] || SCENES['self-care'];
  return (
    <svg viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice" className={className} aria-hidden="true" focusable="false">
      {scene(id)}
    </svg>
  );
}

export default CategoryArt;
