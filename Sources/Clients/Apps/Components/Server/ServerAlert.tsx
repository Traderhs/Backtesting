import {useEffect, useState} from "react";
import {createPortal} from "react-dom";
import {AlertTriangle, X} from "lucide-react";
import {useFloat} from "@/Components/Shell/useFloat";

interface ServerAlertProps {
    serverError: boolean;
    message?: string;
}

// 알림이 둘 이상 떠도 겹치지 않게 본문 아래 가운데 한 줄 묶음에 쌓음
function toastStack(): HTMLElement {
    let el = document.getElementById('bb-toasts');
    if (!el) {
        el = document.createElement('div');
        el.id = 'bb-toasts';
        el.className = 'bb bb-toasts';
        document.body.appendChild(el);
    }

    return el;
}

/**
 * 서버 종료 · 데이터 오류 알림
 * 본문 아래 가운데에 한 줄 알림으로 표시하고, 닫을 수 있게 함 (화면을 막지 않음)
 */
export default function ServerAlert({serverError, message}: ServerAlertProps) {
    const [visible, setVisible] = useState(serverError);
    const {shown, closing} = useFloat(visible, 150);

    useEffect(() => {
        setVisible(serverError);
    }, [serverError]);

    if (!shown) {
        return null;
    }

    return createPortal(
        <div className={`bb-banner${closing ? ' closing' : ''}`} role="alert">
            <AlertTriangle size={15} className="bb-banner-icon"/>
            <span className="bb-banner-text">{message ? message : '서버가 종료되었습니다'}</span>
            <button type="button" className="bb-ib bb-banner-close" aria-label="알림 닫기"
                    onClick={() => setVisible(false)}>
                <X size={14}/>
            </button>
        </div>,
        toastStack()
    );
}
