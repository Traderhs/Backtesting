import './CheckBox.css';

/**
 * 앱 공용 체크 상자
 * - 진짜 checkbox(키보드 · 스크린 리더) 위에 그린 상자를 겹침. 감싼 label 어디를 눌러도 켜고 끔
 * - 켜짐: 흰 바탕 + 검은 체크 / 일부: 흰 바탕 + 가로줄 / 꺼짐: 빈 테두리
 */
export function CheckBox({checked, indeterminate = false, onChange, label, disabled}: {
    checked: boolean;
    indeterminate?: boolean;
    onChange: (checked: boolean) => void;
    label?: string;
    disabled?: boolean;
}) {
    return (
        <span className="bb-cbx">
            <input
                type="checkbox"
                checked={checked}
                disabled={disabled}
                aria-label={label}
                ref={el => {
                    if (el) {
                        el.indeterminate = indeterminate;
                    }
                }}
                onChange={e => onChange(e.target.checked)}
            />
            <span className="bb-cbx-box" aria-hidden="true">
                <svg className="bb-cbx-ck" viewBox="0 0 16 16"><path pathLength={1} d="M4.2 8.3 6.9 11 11.8 5.4"/></svg>
                <svg className="bb-cbx-mx" viewBox="0 0 16 16"><path pathLength={1} d="M4.75 8h6.5"/></svg>
            </span>
        </span>
    );
}
