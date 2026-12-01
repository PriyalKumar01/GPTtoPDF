'use client';

import React from 'react';

interface ToolAuthGateProps {
  toolName?: string;
  children: React.ReactNode;
}

export function ToolAuthGate({ children }: ToolAuthGateProps) {
  return <>{children}</>;
}
