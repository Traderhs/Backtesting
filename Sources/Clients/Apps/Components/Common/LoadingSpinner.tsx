import React, {useLayoutEffect, useRef, useState} from 'react';
import {useLeave} from '@/Components/Shell/useLeave';
import './LoadingSpinner.css';

// 지금 떠 있는 스피너 수 · 마지막 스피너가 사라진 시각
//   한 스피너가 다른 스피너로 바로 이어질 때(코드 불러오기 → 화면 자체 로딩 → 차트 로딩) 하나처럼 보이게 하는 데 씀
let live = 0;
let lastGone = -Infinity;
const HANDOFF_MS = 200;

// 회전 시작 시각을 문서 시계 0 에 맞춤 → 어느 스피너든 같은 순간 같은 각도
const syncRing = (el: HTMLElement) => {
    const anim = el.querySelector('.loading-spinner-ring')?.getAnimations()[0];
    if (anim) {
        anim.startTime = 0;
    }
};

// 로딩 스피너: 본문 바탕과 같은 막 + 가운데 고리
//   새로 나타날 때만 짧게 흐려졌다 보임. 다른 스피너를 이어받으면 흐려짐 없이 바로 보이고,
//   고리 회전은 모든 스피너가 같은 시계를 따라 이어받아도 각도가 튀지 않음
//   다 되면 막이 걷히듯 사라져 화면이 뚝 나타나지 않음
const LoadingSpinner: React.FC = () => {
    const [handoff] = useState(() => live > 0 || performance.now() - lastGone < HANDOFF_MS);
    const ref = useRef<HTMLDivElement>(null);
    useLeave(ref, 240, syncRing);

    useLayoutEffect(() => {
        live++;
        syncRing(ref.current!);
        return () => {
            live--;
            lastGone = performance.now();
        };
    }, []);

    return (
        <div ref={ref} className={`loading-screen${handoff ? ' handoff' : ''}`} role="status" aria-label="불러오는 중">
            <div className="loading-spinner-frame">
                <div className="loading-spinner-ring"/>
            </div>
        </div>
    );
};

export default LoadingSpinner;
