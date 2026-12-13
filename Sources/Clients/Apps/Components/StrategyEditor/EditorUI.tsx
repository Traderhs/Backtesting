import React, {useLayoutEffect, useRef, useState} from 'react';
import {FileText, FolderOpen} from 'lucide-react';
import PathResetButton from './PathResetButton';

/**
 * 전략 에디터 공통 화면 조각
 * - 모양만 담당하고 동작은 모두 호출하는 쪽의 핸들러를 그대로 씀
 */

// 제목 · 설명 · 우측 동작이 있는 설정 묶음
export function EditorGroup({title, count, desc, actions, plain, className, children}: {
    title: string;
    count?: React.ReactNode;
    desc?: React.ReactNode;
    actions?: React.ReactNode;
    plain?: boolean; // true면 배경 상자 없이 내용만
    className?: string;
    children: React.ReactNode;
}) {
    return (
        <section className={`se-sec${className ? ` ${className}` : ''}`}>
            <div className="se-sec-h">
                <div className="se-sec-t">
                    <h2>{title}</h2>
                    {count !== undefined && <span className="se-sec-cnt num">{count}</span>}
                    {desc && <p>{desc}</p>}
                </div>
                {actions && <div className="se-sec-act">{actions}</div>}
            </div>
            {plain ? children : <div className="se-grp">{children}</div>}
        </section>
    );
}

// 이름 · 설명 | 컨트롤 한 줄
export function EditorRow({label, hint, stack, children}: {
    label: React.ReactNode;
    hint?: React.ReactNode;
    stack?: boolean; // 컨트롤을 세로로 쌓음
    children: React.ReactNode;
}) {
    return (
        <div className="se-row">
            <div className="se-row-label">
                <b>{label}</b>
                {hint && <span>{hint}</span>}
            </div>
            <div className={`se-row-value${stack ? ' stack' : ''}`}>{children}</div>
        </div>
    );
}

// 경로를 '앞부분(흐리게) + 마지막 이름(밝게)'으로 나눔
export function splitPath(path: string) {
    const p = (path || '').replace(/\\/g, '/').replace(/\/+$/, '');
    const i = p.lastIndexOf('/');

    if (i < 0) {
        return {head: '', tail: p};
    }

    return {head: p.slice(0, i + 1), tail: p.slice(i + 1)};
}

// 경로 표시 (앞부분은 말줄임, 마지막 이름은 항상 보임)
export function PathText({value, placeholder}: { value: string; placeholder: string }) {
    if (!value) {
        return <span className="se-path-text empty">{placeholder}</span>;
    }

    const {head, tail} = splitPath(value);

    return (
        <span className="se-path-text" data-tip-full={value}>
            {head && <span className="head">{head}</span>}
            <span className="tail">{tail}</span>
        </span>
    );
}

// 읽기 전용 경로 칸 + 기본값 · 찾아보기 버튼
export function PathField({value, placeholder, onReset, onBrowse, browseTitle, disabled, kind = 'folder'}: {
    value: string;
    placeholder: string;
    onReset?: () => void;
    onBrowse?: () => void;
    browseTitle?: string;
    disabled?: boolean;
    kind?: 'folder' | 'file';
}) {
    const Icon = kind === 'file' ? FileText : FolderOpen;

    return (
        <div className={`se-path${disabled ? ' disabled' : ''}`}>
            <Icon size={15} strokeWidth={1.75} className="se-path-icon" aria-hidden="true"/>
            <PathText value={value} placeholder={placeholder}/>
            {onReset && <PathResetButton onClick={onReset}/>}
            {onBrowse && (
                <button
                    type="button"
                    onClick={onBrowse}
                    className="se-ib"
                    data-tip={browseTitle || '찾아보기'}
                    aria-label={browseTitle || '찾아보기'}
                    disabled={disabled}
                >
                    <FolderOpen size={15} strokeWidth={1.75}/>
                </button>
            )}
        </div>
    );
}

// 켜기/끄기 스위치 (+ 선택적 글자)
export function Switch({checked, onChange, label, text}: {
    checked: boolean;
    onChange: (checked: boolean) => void;
    label: string;
    text?: React.ReactNode;
}) {
    return (
        <label className={`se-switch${text ? ' with-text' : ''}`} data-tip={text ? undefined : label}>
            <input
                type="checkbox"
                role="switch"
                aria-label={label}
                checked={checked}
                onChange={(e) => onChange(e.target.checked)}
            />
            <span className="se-switch-track" aria-hidden="true"/>
            {text && <span className="se-switch-text">{text}</span>}
        </label>
    );
}

// 스위치 목록 한 줄
export function SwitchRow({checked, onChange, children, extra}: {
    checked: boolean;
    onChange: (checked: boolean) => void;
    children: string;
    extra?: React.ReactNode;    // 이름 바로 뒤 (설명 아이콘 등, 눌러도 켜고 끄지 않음)
}) {
    return (
        <label className="se-ck">
            <span className="se-ck-label">{children}</span>
            {extra && <span className="se-ck-extra" onClick={e => e.preventDefault()}>{extra}</span>}
            <input
                type="checkbox"
                role="switch"
                checked={checked}
                onChange={(e) => onChange(e.target.checked)}
            />
            <span className="se-switch-track" aria-hidden="true"/>
        </label>
    );
}

// 두세 개 중 하나 고르기 (선택 표시가 버튼 사이를 미끄러져 이동)
export function Segmented<T extends string>({value, options, onChange, label}: {
    value: T;
    options: { value: T; label: string; badge?: React.ReactNode }[];     // badge: 이름 옆 작은 숫자 등
    onChange: (value: T) => void;
    label: string;
}) {
    const wrapRef = useRef<HTMLDivElement | null>(null);
    const [thumb, setThumb] = useState<{ x: number; w: number } | null>(null);
    const [animate, setAnimate] = useState(false);

    useLayoutEffect(() => {
        const wrap = wrapRef.current;
        if (!wrap) {
            return;
        }

        const measure = () => {
            const btn = wrap.querySelector<HTMLElement>('button.on');
            // 숨은 탭 안에서는 크기가 0이므로 보일 때 다시 잼
            if (!btn || btn.getBoundingClientRect().width === 0) {
                setThumb(null);
                return;
            }

            // 소수 픽셀까지 맞춤 (offsetLeft/Width는 정수로 반올림됨)
            const wr = wrap.getBoundingClientRect();
            const br = btn.getBoundingClientRect();
            const x = br.left - wr.left - wrap.clientLeft;
            const w = br.width;

            setThumb(prev => (prev && prev.x === x && prev.w === w) ? prev : {x, w});
        };

        measure();

        const ro = new ResizeObserver(measure);
        ro.observe(wrap);

        return () => ro.disconnect();
    }, [value, options.length]);

    // 처음 그릴 때는 이동 애니메이션 없이
    useLayoutEffect(() => {
        if (thumb && !animate) {
            const id = requestAnimationFrame(() => setAnimate(true));
            return () => cancelAnimationFrame(id);
        }
    }, [thumb, animate]);

    return (
        <div className="se-seg" role="radiogroup" aria-label={label} ref={wrapRef}>
            {thumb && (
                <span
                    className="se-seg-thumb"
                    aria-hidden="true"
                    style={{
                        width: thumb.w,
                        transform: `translateX(${thumb.x}px)`,
                        transition: animate ? undefined : 'none'
                    }}
                />
            )}
            {options.map(o => (
                <button
                    key={o.value}
                    type="button"
                    role="radio"
                    aria-checked={value === o.value}
                    className={value === o.value ? 'on' : ''}
                    onClick={() => onChange(o.value)}
                >
                    <span>{o.label}</span>
                    {o.badge}
                </button>
            ))}
        </div>
    );
}
