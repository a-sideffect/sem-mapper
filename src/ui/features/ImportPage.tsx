import { useState } from 'react';
import { FileImport } from './FileImport';
import { TranscriptImport } from './TranscriptImport';

export function ImportPage() {
  const [notice, setNotice] = useState<string | null>(null);
  const done = (m: string) => setNotice(m);
  return (
    <>
      {notice && (
        <div className="alert alert-ok" role="status">
          {notice}
        </div>
      )}
      <TranscriptImport onDone={done} />
      <FileImport onDone={done} />
    </>
  );
}
