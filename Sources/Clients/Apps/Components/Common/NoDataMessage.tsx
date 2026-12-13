import React from 'react';
import {CircleAlert, Inbox} from 'lucide-react';

interface NoDataMessageProps {
    message?: string;                    // 제목 한 줄
    description?: React.ReactNode;       // 아래 설명 (무엇 때문인지 · 무엇을 하면 되는지)
    icon?: 'empty' | 'error' | React.ReactNode;
    action?: React.ReactNode;            // 설명 아래 버튼 (예: 필터 초기화)
    fontSize?: string;
    justifyContent?: 'flex-start' | 'center' | 'flex-end';
    alignItems?: 'flex-start' | 'center' | 'flex-end';
    customStyle?: React.CSSProperties;
}

// 빈 화면 안내 (데이터 없음 · 읽기 실패): 화면 가운데 아이콘 · 제목 · 설명 (· 버튼)
const NoDataMessage: React.FC<NoDataMessageProps> = ({
                                                         message = "데이터가 존재하지 않습니다",
                                                         description,
                                                         icon = 'empty',
                                                         action,
                                                         fontSize,
                                                         justifyContent,
                                                         alignItems,
                                                         customStyle
                                                     }) => (
    <div className="bb-empty" role="status" style={{justifyContent, alignItems, ...customStyle}}>
        <div className={`bb-empty-ico${icon === 'error' ? ' err' : ''}`} aria-hidden="true">
            {icon === 'empty' ? <Inbox size={20} strokeWidth={1.75}/>
                : icon === 'error' ? <CircleAlert size={20} strokeWidth={1.75}/>
                    : icon}
        </div>
        <h2 className="bb-empty-title" style={fontSize ? {fontSize} : undefined}><span>{message}</span></h2>
        {description && <p className="bb-empty-desc">{description}</p>}
        {action && <div className="bb-empty-act">{action}</div>}
    </div>
);

export default NoDataMessage;
