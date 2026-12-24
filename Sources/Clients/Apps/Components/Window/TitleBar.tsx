import {type ReactNode, useEffect, useState} from 'react';
import {Filter} from 'lucide-react';
import {TAB_GROUP, TAB_LABEL} from '@/Components/Shell/nav';
import {NARROW, useMedia} from '@/Components/Shell/useMedia';

interface TitleBarProps {
    activeTab: string;
    showFilterButton?: boolean;
    filterOpen?: boolean;
    filterActive?: boolean;      // 필터가 거래를 걸러 내는 중 (버튼에 금색 점)
    onToggleFilter?: () => void;
    children?: ReactNode;        // 화면별 동작 (거래 차트의 타임프레임)
}

/**
 * 상단바 (이전 타이틀바): 창 드래그 영역 + 현재 화면 위치 + 화면별 동작 + 창 버튼
 * - 전략 에디터의 실행/중지 · 로그 버튼은 #titlebar-actions-portal 로 들어옴 (기존과 같음)
 * - 최대화 상태면 '복원' 버튼으로 바뀜
 */
export default function TitleBar({
                                     activeTab,
                                     showFilterButton,
                                     filterOpen,
                                     filterActive,
                                     onToggleFilter,
                                     children
                                 }: TitleBarProps) {
    const [isMax, setIsMax] = useState(false);
    const narrow = useMedia(NARROW);    // 좁은 창: 필터 버튼은 아이콘만, 글자는 툴팁으로

    useEffect(() => {
        // 초기 상태 확인
        (async () => {
            try {
                if ((window as any).electronAPI?.isMaximized) {
                    const r = await (window as any).electronAPI.isMaximized();
                    setIsMax(Boolean(r));
                }
            } catch {
                // 무시
            }
        })();

        const onMax = () => setIsMax(true);
        const onUnmax = () => setIsMax(false);

        (window as any).electronAPI?.onWindowMaximized?.(onMax);
        (window as any).electronAPI?.onWindowUnmaximized?.(onUnmax);
    }, []);

    const handleMin = () => {
        (window as any).electronAPI?.minimize?.();
    };

    const handleMax = () => {
        (window as any).electronAPI?.toggleMaximize?.();
    };

    const handleClose = () => {
        (window as any).electronAPI?.close?.();
    };

    const title = TAB_LABEL[activeTab] || activeTab;

    return (
        <header className="bb bb-topbar">
            <div className="bb-title">
                <span className="bb-crumb">{TAB_GROUP[activeTab]}</span>
                <span className="bb-crumb sep" aria-hidden="true">/</span>
                <h1>{title}</h1>
            </div>

            <span className="bb-sp"/>

            <div id="titlebar-actions-portal" className="flex items-center min-w-0">{children}</div>

            {showFilterButton && (
                <button type="button" className={`bb-btn ${filterOpen ? 'on' : ''}`}
                        aria-label={filterActive ? '거래 필터 (거르는 중)' : '거래 필터'}
                        data-tip={narrow ? (filterActive ? '거래 필터\n거르는 중' : '거래 필터') : undefined}
                        aria-pressed={Boolean(filterOpen)} onClick={onToggleFilter}>
                    <Filter size={16} strokeWidth={1.75}/>
                    <span>거래 필터</span>
                    {/* 결과 건수는 필터 패널 꼬리에만 · 여기는 거르는 중인지만 (패널이 열려 있든 닫혀 있든 같음) */}
                    {filterActive && <i className="bb-fdot" aria-hidden="true"/>}
                </button>
            )}

            <div className="bb-win">
                <button type="button" onClick={handleMin} data-tip="최소화" aria-label="최소화">
                    <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
                        <path d="M0 5.5h10" stroke="currentColor" strokeWidth="1"/>
                    </svg>
                </button>
                <button type="button" onClick={handleMax} data-tip={isMax ? '복원' : '최대화'}
                        aria-label={isMax ? '복원' : '최대화'}>
                    {isMax ? (
                        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor"
                             strokeWidth={1}
                             aria-hidden="true">
                            <path d="M2.5 0.5H8.5Q9.5 0.5 9.5 1.5V7.5"/>
                            <rect x={0.5} y={2.5} width={7} height={7} rx={1}/>
                        </svg>
                    ) : (
                        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor"
                             strokeWidth={1}
                             aria-hidden="true">
                            <rect x={0.5} y={0.5} width={9} height={9} rx={1}/>
                        </svg>
                    )}
                </button>
                <button type="button" className="close" onClick={handleClose} data-tip="닫기" aria-label="닫기">
                    <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
                        <path d="M0.5 0.5L9.5 9.5M9.5 0.5L0.5 9.5" stroke="currentColor" strokeWidth="1"/>
                    </svg>
                </button>
            </div>
        </header>
    );
}
