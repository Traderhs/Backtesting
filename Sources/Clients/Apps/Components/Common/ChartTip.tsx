import React, {useLayoutEffect, useRef} from 'react';
import {createPortal} from 'react-dom';
import {placeChartTip} from './Tooltip';

/* ---------- 차트 값 툴팁 (모든 차트 같은 모양 · 자리, Tooltip.css 의 .bb-ctip) ---------- */

export interface CtipRow {
    label: string;
    value: string;
    tone?: string;      // 'up' | 'dn'
    color?: string;     // 선 색 표시
    sep?: boolean;      // 이 줄 위에 구분선
}

export interface CtipArea {
    l: number;
    t: number;
    r: number;
    b: number;
}

const EDGE = 8;         // 창 가장자리 여백 (설명 툴팁과 같음)

/**
 * area 를 주면 차트 상자 좌표(그림 영역 안에 머묾), 주지 않으면 창 좌표(clientX · clientY)
 * - 창 좌표일 때 within(카드 등)을 주면 그 상자 안쪽에 머묾: 가장자리에 닿으면 반대쪽으로 꺾임 (성과 분석 차트와 같음)
 */
export function ChartTip({x, y, area, within, title, sub, rows}: {
    x: number;
    y: number;
    area?: CtipArea;
    within?: Element | null;
    title: string;
    sub?: string;
    rows: CtipRow[];
}) {
    const ref = useRef<HTMLDivElement | null>(null);
    useLayoutEffect(() => {
        if (ref.current) {
            let box = area;
            if (!box) {
                box = {l: EDGE, t: EDGE, r: window.innerWidth - EDGE, b: window.innerHeight - EDGE};
                const c = within?.getBoundingClientRect();
                if (c) {
                    box = {
                        l: Math.max(box.l, c.left + EDGE), t: Math.max(box.t, c.top + EDGE),
                        r: Math.min(box.r, c.right - EDGE), b: Math.min(box.b, c.bottom - EDGE),
                    };
                }
            }
            placeChartTip(ref.current, x, y, box);
        }
    });

    const box = (
        <div ref={ref} className={`bb-ctip${area ? '' : ' fixed'}`} style={{left: -9999, top: -9999}}>
            <div className="bb-ctip-h"><b>{title}</b>{sub && <span>{sub}</span>}</div>
            <div className="bb-ctip-b">
                {rows.map((r, i) => (
                    <React.Fragment key={i}>
                        {r.sep && <div className="bb-ctip-sep"/>}
                        <div className="bb-ctip-r">
                            <span>{r.color && <i style={{background: r.color}}/>}{r.label}</span>
                            <strong className={r.tone || undefined}>{r.value}</strong>
                        </div>
                    </React.Fragment>
                ))}
            </div>
        </div>
    );

    return area ? box : createPortal(box, document.body);
}
