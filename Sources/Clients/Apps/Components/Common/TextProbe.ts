// 글자 폭 재기 (화면 전체가 공유하는 보이지 않는 상자)
// - 격리된 상자(contain: strict) 안에서 재서, 글자를 바꿔 잴 때 그 상자만 다시 배치됨
//   (문서에 바로 붙이면 잴 때마다 문서 전체를 다시 배치해야 해서, 칸이 많은 표에서 필터를 바꿀 때 크게 느려짐)
// - 숫자 모양(tabular-nums)은 칸과 같게 고정, 글꼴은 칸의 계산된 스타일을 옮김
let host: HTMLDivElement | null = null;
let probe: HTMLSpanElement | null = null;

const PROBE_CSS = 'position:absolute;left:0;top:0;white-space:nowrap;font-variant-numeric:tabular-nums';

function probeHost(): HTMLDivElement {
    if (!host || !host.isConnected) {
        host = document.createElement('div');
        host.setAttribute('aria-hidden', 'true');
        host.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;overflow:hidden;visibility:hidden;pointer-events:none;contain:strict';
        document.body.appendChild(host);
        probe = null;
    }
    return host;
}

// 하나씩 잴 때 (글꼴 · 글자를 바꿔 가며)
export function textProbe(): HTMLSpanElement {
    const h = probeHost();
    if (!probe || probe.parentNode !== h) {
        probe = document.createElement('span');
        probe.style.cssText = PROBE_CSS;
        h.appendChild(probe);
    }
    return probe;
}

export interface ProbeFont {
    fontFamily: string;
    fontSize: string;
    fontWeight: string;
    fontStyle: string;
    fontStretch: string;
    letterSpacing: string;
}

// 칸의 글꼴 (읽기만: 쓰기와 섞지 않게 먼저 다 읽어 둠)
export function fontOf(el: HTMLElement): ProbeFont {
    const cs = getComputedStyle(el);
    return {
        fontFamily: cs.fontFamily,
        fontSize: cs.fontSize,
        fontWeight: cs.fontWeight,
        fontStyle: cs.fontStyle,
        fontStretch: cs.fontStretch,
        letterSpacing: cs.letterSpacing,
    };
}

// 여러 글자를 한 번에: 다 써 넣고 → 한 번 배치 → 다 읽음
export function measureTexts(items: { text: string; font: ProbeFont }[]): number[] {
    if (items.length === 0) {
        return [];
    }
    const h = probeHost();
    const frag = document.createDocumentFragment();
    const spans = items.map(({text, font}) => {
        const s = document.createElement('span');
        s.style.cssText = PROBE_CSS;
        s.style.fontFamily = font.fontFamily;
        s.style.fontSize = font.fontSize;
        s.style.fontWeight = font.fontWeight;
        s.style.fontStyle = font.fontStyle;
        s.style.fontStretch = font.fontStretch;
        s.style.letterSpacing = font.letterSpacing;
        s.textContent = text;
        frag.appendChild(s);
        return s;
    });
    h.appendChild(frag);
    const widths = spans.map(s => s.getBoundingClientRect().width);
    spans.forEach(s => s.remove());
    return widths;
}
