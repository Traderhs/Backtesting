import {useMemo, useState} from 'react';
import {ChevronDown, History} from 'lucide-react';
import Dropdown from '@/Components/Shell/Dropdown';
import {useResults} from '@/Contexts/ResultsContext';
import {formatResultName} from '@/Components/Shell/nav';

// 'yyyy-mm-dd hh:mm:ss' → 날짜 · 시각 (시각은 보조 색)
const ResultLabel = ({label}: { label: string }) => {
    const [d, t] = label.split(' ');

    return (
        <span className="bb-num bb-run-label">
            {d}{t && <span className="t">{t}</span>}
        </span>
    );
};

/**
 * 백테스팅 결과 선택 드롭다운 (공통 드롭다운 사용)
 * - 열 때 결과 목록 자동 새로고침 (기존 동작 유지)
 * - 새로고침 중에는 선택 무시, 선택 처리 중에는 다시 열 수 없음
 */
export default function ResultPicker() {
    const {results, selectedResult, selectResult, refreshResults} = useResults();
    const [isLoading, setIsLoading] = useState(false);
    const [localSelecting, setLocalSelecting] = useState(false);

    const options = useMemo(() => (results || []).map(r => ({
        value: r.name,
        label: <ResultLabel label={formatResultName(r.name)}/>
    })), [results]);

    const onOpenChange = (open: boolean) => {
        if (!open) {
            return;
        }

        setIsLoading(true);
        refreshResults().catch(() => {
        }).finally(() => setIsLoading(false));
    };

    const onSelectOption = async (name: string) => {
        // 새로고침 중이면 선택 무시 (기존 동작)
        if (isLoading) {
            return;
        }

        setLocalSelecting(true);

        try {
            await selectResult(name || null);
        } catch (err) {
            console.error('selectResult failed', err);
        } finally {
            setLocalSelecting(false);
        }
    };

    if (options.length === 0) {
        return (
            <div className="bb-run-empty">
                백테스팅 결과 없음
                <span>실행하면 여기에 쌓입니다</span>
            </div>
        );
    }

    const selected = (results || []).find(r => r.name === selectedResult);

    return (
        <Dropdown
            className="bb-run"
            triggerClassName="bb-run-btn"
            listClassName="bb-run-list"
            ariaLabel="백테스팅 결과 선택"
            value={selectedResult}
            options={options}
            busy={localSelecting}
            onOpenChange={onOpenChange}
            onChange={(name) => {
                onSelectOption(name).then();
            }}
            renderTrigger={() => (
                <>
                    {/* 좁은 창(아이콘만 보이는 사이드바)에서 글자 대신 보임 */}
                    <History size={18} strokeWidth={1.75} className="ic" aria-hidden="true"/>
                    {localSelecting
                        ? <span className="bb-run-label" style={{color: 'var(--bb-t2)'}}>불러오는 중…</span>
                        : selected
                            ? <ResultLabel label={formatResultName(selected.name)}/>
                            : <span className="bb-run-label" style={{color: 'var(--bb-t2)'}}>결과 선택</span>}
                    <ChevronDown size={15} className="chev" aria-hidden="true"/>
                </>
            )}
        />
    );
}
