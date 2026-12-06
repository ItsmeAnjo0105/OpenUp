import { useEffect, useState } from 'react';
import { IconRobot, IconPlus, IconTrash } from '@tabler/icons-react';
import AdminLayout from '../components/AdminLayout';
import AdminTopBar from '../components/AdminTopBar';
import ConfirmDialog from '../components/ConfirmDialog';
import { API_URL, authHeader } from '../config';
import { confirmAction } from '../utils/confirm';
import { playHover, playClick } from '../utils/sound';

function AdminAIManagement() {
  const [rules, setRules] = useState([]);
  const [newPhrase, setNewPhrase] = useState('');
  const [ruleError, setRuleError] = useState('');

  const [confirmDialog, setConfirmDialog] = useState(null);

  const loadRules = () => {
    fetch(`${API_URL}/admin/escalation-rules`, { headers: authHeader() })
      .then((res) => res.json())
      .then((data) => { if (Array.isArray(data)) setRules(data); })
      .catch(() => setRuleError('Could not load escalation rules.'));
  };


  useEffect(() => { loadRules(); }, []);

  const addRule = async (e) => {
    e.preventDefault();
    setRuleError('');
    if (!newPhrase.trim()) return;
    try {
      const res = await fetch(`${API_URL}/admin/escalation-rules`, {
        method: 'POST',
        headers: { ...authHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ phrase: newPhrase }),
      });
      const data = await res.json();
      if (!res.ok) { setRuleError(data.error || 'Could not add phrase.'); return; }
      setNewPhrase('');
      loadRules();
    } catch {
      setRuleError('Could not reach the server.');
    }
  };

  const removeRule = async (ruleId) => {
    try {
      const res = await fetch(`${API_URL}/admin/escalation-rules/${ruleId}`, { method: 'DELETE', headers: authHeader() });
      if (res.ok) setRules((prev) => prev.filter((r) => r.rule_id !== ruleId));
    } catch {
      // leave as-is
    }
  };

  return (
    <AdminLayout>
      <div className="flex items-start justify-between gap-4 mb-1">
        <div>
          <h1 className="font-display text-2xl font-semibold flex items-center gap-2">
            <IconRobot size={22} className="text-brand-primary" /> AI Management
          </h1>
          <p className="text-brand-ink/60 text-sm">Crisis detection keywords. Emergency contacts are in Settings → Emergency Contacts.</p>
        </div>
        <AdminTopBar />
      </div>

      <div className="bg-brand-surface rounded-2xl shadow-sm p-6 mt-6 mb-6">
        <h2 className="font-display text-base font-semibold mb-1">Configure Escalation Rules</h2>
        <p className="text-xs text-brand-ink/50 mb-4">
          If a resident's message or voice journal entry contains any of these phrases, it's treated as a
          crisis: an escalation is attempted immediately, matching them with an available psychologist or
          queuing them. Used by both the AI Crisis Companion and Voice Journal.
        </p>

        {ruleError && <p className="text-sm text-red-600 mb-3">{ruleError}</p>}

        <form onSubmit={(e) => {
            e.preventDefault();
            confirmAction({
              title: 'Add Escalation Keyword',
              message: 'Messages containing this keyword will be flagged for crisis follow-up.',
              question: 'Are you sure you want to add this escalation rule?',
              cancelLabel: 'Go Back', confirmLabel: 'Yes, Add Rule', tone: 'neutral',
              onConfirm: () => addRule({ preventDefault() {} }),
            });
          }} className="flex gap-2 mb-4">
          <input
            value={newPhrase}
            onChange={(e) => setNewPhrase(e.target.value)}
            placeholder="Add a phrase..."
            className="flex-1 border border-brand-ink/15 rounded-lg px-3 py-2 text-sm"
          />
          <button
            type="submit"
            onMouseEnter={playHover}
            onClick={playClick}
            className="interactive flex items-center gap-1.5 text-xs font-medium px-4 py-2 rounded-full text-white"
            style={{ backgroundColor: '#2b4d3f' }}
          >
            <IconPlus size={14} /> Add
          </button>
        </form>

        <div className="flex flex-wrap gap-2">
          {rules.map((r) => (
            <span key={r.rule_id} className="flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-full bg-brand-ink/5 text-brand-ink/70">
              {r.phrase}
              <button onClick={() => { playClick(); removeRule(r.rule_id); }} onMouseEnter={playHover} className="interactive text-brand-ink/40 hover:text-red-600">
                <IconTrash size={12} />
              </button>
            </span>
          ))}
        </div>
      </div>

      <ConfirmDialog dialog={confirmDialog} onClose={() => setConfirmDialog(null)} />
    </AdminLayout>
  );
}

export default AdminAIManagement;
