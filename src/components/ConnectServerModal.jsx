import React from 'react';
import Auth from './Auth';

export default function ConnectServerModal({ isOpen, onClose, onConnect, connectionError, onClearError }) {
    if (!isOpen) return null;

    return (
        <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm overflow-y-auto">
            <Auth
                onConnect={onConnect}
                connectionError={connectionError}
                onClearError={onClearError}
                onCancel={onClose}
            />
        </div>
    );
}
