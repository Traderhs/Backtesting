/**
 * 타임프레임 이름 ('1m' · '4h' · '1d' · '1w' · '1M') 의 길이 · 표시 글자 · 차트에서 고를 수 있는 목록
 */

const UNITS: Record<string, { text: string; seconds: number }> = {
    ms: {text: '밀리초', seconds: 0.001},
    s: {text: '초', seconds: 1},
    m: {text: '분', seconds: 60},
    h: {text: '시간', seconds: 3600},
    d: {text: '일', seconds: 86400},
    w: {text: '주', seconds: 7 * 86400},
    // 달력의 달 · 해는 길이가 들쭉날쭉: 봉 안의 시각이 다음 봉으로 넘어가지 않게 가장 긴 것으로
    M: {text: '개월', seconds: 31 * 86400},
    y: {text: '년', seconds: 366 * 86400}
};

const parse = (name: string) => {
    const match = /^(\d+)\s*(ms|[smhdwMy])$/.exec(name.trim());

    return match ? {count: Number(match[1]), unit: UNITS[match[2]]} : null;
};

// 봉 하나의 길이 (초). 모르는 형식은 1분
export const timeframeSeconds = (name: string): number => {
    const parsed = parse(name);

    return parsed ? parsed.count * parsed.unit.seconds : 60;
};

// '1m' → '1분', '1h' → '1시간', '1M' → '1개월'. 모르는 형식은 그대로
export const timeframeText = (name: string): string => {
    const parsed = parse(name);

    return parsed ? `${parsed.count}${parsed.unit.text}` : name;
};

// 차트에서 고를 수 있는 타임프레임 (심볼 · 받아 둔 데이터와 무관하게 늘 같음)
const GROUPS = [
    {label: '분', until: 3600, names: ['1m', '2m', '3m', '5m', '10m', '15m', '30m', '45m']},
    {label: '시간', until: 86400, names: ['1h', '2h', '3h', '4h', '6h', '8h', '12h']},
    {label: '일 · 주 · 월', until: Infinity, names: ['1d', '3d', '1w', '1M']}
];

export const byLength = (a: string, b: string) => timeframeSeconds(a) - timeframeSeconds(b);

// 묶음마다 짧은 것부터. 목록에 없는 전략의 타임프레임(own)은 제자리에 끼움
export const listTimeframes = (own: string) => {
    const known = GROUPS.some(group => group.names.includes(own));
    const home = GROUPS.find(group => timeframeSeconds(own) < group.until);

    return GROUPS.map(group => ({
        label: group.label,
        names: !known && group === home ? [...group.names, own].sort(byLength) : group.names
    }));
};
