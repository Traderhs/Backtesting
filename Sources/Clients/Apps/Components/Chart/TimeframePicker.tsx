import {useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore} from 'react';
import {flushSync} from 'react-dom';
import {ChevronDown, Star} from 'lucide-react';
import {byLength, listTimeframes, timeframeText} from '@/Components/Common/Timeframe';
import Dropdown from '@/Components/Shell/Dropdown';
import SlideMark from '@/Components/Shell/SlideMark';
import './TimeframePicker.css';

/* ---------- 즐겨찾기 (이 컴퓨터에 기억) ---------- */

const STORE_KEY = 'backboard.timeframes';
const DEFAULT_STARRED = ['1m', '15m', '1h', '4h', '1d'];

const readStarred = (): string[] => {
    try {
        const saved = JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null');

        return Array.isArray(saved) ? saved.filter(name => typeof name === 'string') : DEFAULT_STARRED;
    } catch {
        return DEFAULT_STARRED;
    }
};

let starred = readStarred();
const watchers = new Set<() => void>();
const getStarred = () => starred;
const watchStarred = (watcher: () => void) => {
    watchers.add(watcher);

    return () => {
        watchers.delete(watcher);
    };
};

const toggleStar = (name: string) => {
    starred = starred.includes(name) ? starred.filter(other => other !== name) : [...starred, name];
    try {
        localStorage.setItem(STORE_KEY, JSON.stringify(starred));
    } catch {
        // 저장하지 못해도 켜 둔 동안은 유지
    }
    watchers.forEach(watcher => watcher());
};

/* ---------- 타이틀바에 들어가는 만큼 ---------- */

const GAP = 2;      // 버튼 사이 (TimeframePicker.css 와 같은 값)

const widthOf = (element: Element) => element.getBoundingClientRect().width;

// 타이틀바의 남은 자리에 들어가지 않아 숨길 버튼. 고른 것은 언제나 보이고, 전략의 것 · 나머지(짧은 것부터) 차례로 채움
const useOverflow = (names: string[], value: string, own: string) => {
    const ref = useRef<HTMLDivElement>(null);
    const [hidden, setHidden] = useState('');

    useLayoutEffect(() => {
        const [bar, more] = ref.current!.children;
        const host = ref.current!.parentElement!;
        const spare = host.previousElementSibling!;     // 타이틀바의 빈 자리

        const fit = () => {
            const widths = [...bar.querySelectorAll('button')].map(button => widthOf(button) + GAP);
            const shown = new Set([value]);
            let room = widthOf(host) + widthOf(spare) - widthOf(more) - widths[names.indexOf(value)];

            for (const name of [own, ...names]) {
                room -= shown.has(name) ? 0 : widths[names.indexOf(name)];

                if (room < 0) {
                    break;
                }

                shown.add(name);
            }

            setHidden(names.filter(name => !shown.has(name)).join());
        };
        const resizer = new ResizeObserver(() => flushSync(fit));     // 넘친 채로 한 프레임도 그리지 않게

        fit();
        resizer.observe(host);
        resizer.observe(spare);

        return () => resizer.disconnect();
    }, [names, value, own]);

    return {ref, hidden: hidden.split(',')};
};

/**
 * 차트 타임프레임 고르기 (타이틀바)
 * - 즐겨찾기는 버튼으로 늘어놓고, 화살표를 누르면 전체 목록 (별로 즐겨찾기를 켜고 끔)
 * - 전략의 타임프레임 · 지금 고른 타임프레임은 즐겨찾기가 아니어도 버튼으로 보임
 */
export default function TimeframePicker({value, own, loading, onPick}: {
    value: string;                      // 고른 타임프레임
    own: string;                        // 전략의 타임프레임 (트레이딩 바)
    loading: boolean;                   // 고른 봉을 받는 중
    onPick: (name: string) => void;
}) {
    const stars = useSyncExternalStore(watchStarred, getStarred);
    const buttons = useMemo(() => [...new Set([...stars, own, value])].sort(byLength), [stars, own, value]);
    const {ref, hidden} = useOverflow(buttons, value, own);
    const [isOpen, setIsOpen] = useState(false);

    // 목록이 열려 있는 동안은 창 끌기를 끔 (끌기 영역은 누른 것을 알 수 없어, 빈 곳을 눌러도 목록이 닫히지 않음)
    useEffect(() => {
        if (!isOpen) {
            return;
        }

        const bar = ref.current!.closest('.bb-topbar')!;
        bar.classList.add('nodrag');

        return () => bar.classList.remove('nodrag');
    }, [isOpen, ref]);

    const options = useMemo(() => listTimeframes(own).flatMap(({label, names}) => names.map((name, i) => {
        const on = stars.includes(name);

        return {
            value: name,
            head: i === 0 ? label : undefined,
            label: (
                <>
                    <span>{timeframeText(name)}</span>
                    {name === own && <span className="tfp-own">전략</span>}
                </>
            ),
            extra: (
                <button
                    type="button"
                    tabIndex={-1}
                    className="tfp-star"
                    aria-pressed={on}
                    aria-label={`${timeframeText(name)} 즐겨찾기`}
                    data-tip={on ? '즐겨찾기에서 빼기' : '즐겨찾기에 추가'}
                    onClick={(e) => {
                        e.stopPropagation();
                        toggleStar(name);
                    }}
                >
                    <Star size={14} strokeWidth={1.75}/>
                </button>
            )
        };
    })), [stars, own]);

    return (
        <div ref={ref} className="tfp">
            <div className="tfp-bar" role="radiogroup" aria-label="타임프레임">
                <SlideMark value={value} className="tfp-mark"/>
                {buttons.map(name => (
                    <button
                        key={name}
                        type="button"
                        role="radio"
                        aria-checked={name === value}
                        className={name === value ? 'on' : hidden.includes(name) ? 'off' : ''}
                        data-tip={name === own ? '전략의 타임프레임' : undefined}
                        onClick={() => onPick(name)}
                    >
                        <span>{timeframeText(name)}</span>
                    </button>
                ))}
            </div>
            <Dropdown
                className="tfp-more"
                listClassName="tfp-list"
                align="right"
                ariaLabel="타임프레임 전체 목록"
                value={value}
                options={options}
                onChange={onPick}
                onOpenChange={setIsOpen}
                renderTrigger={() => loading
                    ? <span className="tfp-ring" aria-label="시세를 받는 중"/>
                    : <ChevronDown size={16} strokeWidth={1.75} aria-hidden="true"/>}
            />
        </div>
    );
}
