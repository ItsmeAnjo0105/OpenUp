import { useEffect, useState } from 'react';
import ConfirmDialog from './ConfirmDialog';
import { registerConfirmHost } from '../utils/confirm';

// Renders dialogs requested through confirmAction() (utils/confirm.js).
function ConfirmHost() {
  const [dialog, setDialog] = useState(null);
  useEffect(() => registerConfirmHost(setDialog), []);
  return <ConfirmDialog dialog={dialog} onClose={() => { dialog?.onCancel?.(); setDialog(null); }} />;
}

export default ConfirmHost;
