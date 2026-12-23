import React, {useLayoutEffect, useRef} from 'react';
import {createPortal} from 'react-dom';
import {placeTip, type TipArea} from './Tooltip';

/* ---------- 차트 값 툴팁 (모든 차트 같은 모양 · 자리, Tooltip.css 의 .bb-ctip) ---------- */

export interface CtipRow {
    label: string;
    value: string;
    tone?: string;      // 'up' | 'dn'
    color?: string;     // 선 색 표시
    sep?: boolean;      // 이 줄 위에 구분선
    on?: boolean;       // 여러 줄 중 지금 값에 해당하는 줄
}

/**
 * area 를 주면 차트 상자 좌표(그림 영역 안에 머묾), 주지 않으면 창 좌표(clientX · clientY)
 * - 창 좌표일 때 within(카드 등)을 주면 그 상자 안쪽에 머묾: 가장자리에 닿으면 반대쪽으로 꺾임 (성과 분석 차트와 같음)
 */
export function ChartTip({x, y, area, within, title, sub, rows, foot}: {
    x: number;
    y: number;
    area?: TipArea;
    within?: Element | null;
    title: string;
    sub?: string;
    rows: CtipRow[];
    foot?: string;      // 맨 아래 안내 (누를 수 있는 것)
}) {
    const ref = useRef<HTMLDivElement | null>(null);
    useLayoutEffect(() => {
        if (ref.current) {
            const c = within?.getBoundingClientRect();
            placeTip(ref.current, x, y, area ?? (c && {
                l: Math.max(0, c.left) + 8, t: Math.max(0, c.top) + 8,
                r: Math.min(window.innerWidth, c.right) - 8, b: Math.min(window.innerHeight, c.bottom) - 8,
            }));
        }
    });

    const steps = rows.some(r => r.on);
    const box = (
        <div ref={ref} className={`bb-ctip${area ? '' : ' fixed'}`} style={{left: -9999, top: -9999}}>
            <div className="bb-ctip-h"><b>{title}</b>{sub && <span>{sub}</span>}</div>
            <div className="bb-ctip-b">
                {rows.map((r, i) => (
                    <React.Fragment key={i}>
                        {r.sep && <div className="bb-ctip-sep"/>}
                        <div className={`bb-ctip-r${r.on ? ' on' : steps ? ' off' : ''}`}>
                            <span>{r.color && <i style={{background: r.color}}/>}{r.label}</span>
                            <strong className={r.tone || undefined}>{r.value}</strong>
                        </div>
                    </React.Fragment>
                ))}
            </div>
            {foot && <div className="bb-ctip-go">{foot}</div>}
        </div>
    );

    return area ? box : createPortal(box, document.body);
}
