import { useEffect } from 'react';
import { deletionId, PrivacyDocument, privacySettings } from './PrivacyDocument';

export default function Privacy() {
  useEffect(() => {
    if (window.location.hash === `#${deletionId}`) {
      document.getElementById(deletionId)?.scrollIntoView();
    }
  }, []);

  return <PrivacyDocument {...privacySettings(import.meta.env)} />;
}
