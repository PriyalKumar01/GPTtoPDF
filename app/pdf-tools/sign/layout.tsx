import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Sign Document Online — Extract Signature, Resize, Rotate & Sign PDFs',
  description:
    'Upload any PDF or document form with zoomed preview, extract your signature cleanly from a photo or PDF, and freely move, resize, and rotate your signature anywhere on the page.',
};

export default function SignDocumentLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
