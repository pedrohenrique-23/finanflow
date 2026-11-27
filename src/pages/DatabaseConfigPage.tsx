import React, { useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Copy,
  Database,
  Download,
} from 'lucide-react';
import {
  getSupabaseCredentials,
  saveSupabaseCredentials,
  testSupabaseConnection,
} from '../services/supabase';
import sqlSchemaCode from '../../supabase/migrations/20261112_cloud_sync_schema.sql?raw';
import investmentsSqlCode from '../../supabase/migrations/20261127_investments.sql?raw';

const fullSqlSchemaCode = `${sqlSchemaCode.trim()}\n\n${investmentsSqlCode.trim()}\n`;

interface DatabaseConfigPageProps {
  onBack?: () => void;
}

export const DatabaseConfigPage: React.FC<DatabaseConfigPageProps> = ({ onBack }) => {
  const creds = getSupabaseCredentials();

  const [supabaseUrl, setSupabaseUrl] = useState(creds.url);
  const [supabaseAnonKey, setSupabaseAnonKey] = useState(creds.anonKey);
  const [testResult, setTestResult] = useState<{ success: boolean; message: string } | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isTesting, setIsTesting] = useState(false);

  const [showSqlModal, setShowSqlModal] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);

  const handleSaveSupabaseConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setTestResult(null);
    try {
      const res = await saveSupabaseCredentials(supabaseUrl, supabaseAnonKey);
      setTestResult({
        success: res.syncedToServer || res.savedLocally,
        message: res.message,
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleTestConnection = async () => {
    setIsTesting(true);
    setTestResult(null);
    try {
      const res = await testSupabaseConnection();
      setTestResult(res);
    } finally {
      setIsTesting(false);
    }
  };

  const handleCopySql = () => {
    navigator.clipboard.writeText(fullSqlSchemaCode);
    setCopiedSql(true);
    setTimeout(() => setCopiedSql(false), 3000);
  };

  return (
    <div className="settings-page" style={{ maxWidth: 860, margin: '0 auto' }}>
      <div
        style={{
          marginBottom: '1.5rem',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '1rem',
          flexWrap: 'wrap',
        }}
      >
        <div>
          <h2 style={{ fontSize: 'var(--text-lg)', fontWeight: 700, color: 'var(--text-primary)' }}>
            Banco de Dados Supabase (PostgreSQL)
          </h2>
          <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
            Gerencie as credenciais de conexão com o Supabase e o script de migração SQL
          </p>
        </div>

        {onBack && (
          <button type="button" onClick={onBack} className="btn btn-secondary btn-sm">
            <ArrowLeft size={14} />
            <span>Voltar ao Sistema</span>
          </button>
        )}
      </div>

      <div className="card" style={{ marginBottom: '1.5rem' }}>
        <div className="card-header">
          <div>
            <h3 className="card-title">
              <Database size={18} style={{ color: 'var(--color-info)' }} />
              <span>Conexão PostgreSQL & RLS</span>
            </h3>
            <span className="card-subtitle">
              Persistência relacional em nuvem com Row Level Security (RLS)
            </span>
          </div>

          <button onClick={() => setShowSqlModal(true)} className="btn btn-secondary btn-sm">
            <Download size={14} />
            <span>Ver Schema SQL</span>
          </button>
        </div>

        <div
          style={{
            padding: '0.85rem',
            backgroundColor: 'var(--bg-surface-elevated)',
            borderRadius: 'var(--radius-md)',
            fontSize: 'var(--text-xs)',
            color: 'var(--text-secondary)',
            marginBottom: '1.25rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.45rem',
          }}
        >
          {creds.isConfigured ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: 'var(--color-income)' }}>
              <CheckCircle2 size={16} />
              <span>
                <strong>Supabase Configurado:</strong> As credenciais do projeto estão ativas e sincronizadas.
              </span>
            </div>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: 'var(--text-muted)' }}>
              <Database size={16} />
              <span>
                <strong>Supabase Não Configurado:</strong> Informe a Project URL e a Anon Key abaixo para conectar ao PostgreSQL em nuvem.
              </span>
            </div>
          )}
        </div>

        <form onSubmit={handleSaveSupabaseConfig}>
          <div className="form-group">
            <label className="form-label" htmlFor="db-sp-url">Project URL</label>
            <input
              id="db-sp-url"
              type="text"
              className="form-input"
              placeholder="https://xyzcompany.supabase.co"
              value={supabaseUrl}
              onChange={(e) => setSupabaseUrl(e.target.value)}
            />
          </div>

          <div className="form-group">
            <label className="form-label" htmlFor="db-sp-key">Project Anon Key (Pública)</label>
            <input
              id="db-sp-key"
              type="password"
              className="form-input"
              placeholder="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
              value={supabaseAnonKey}
              onChange={(e) => setSupabaseAnonKey(e.target.value)}
            />
            <span className="form-hint">
              Nunca utilize a service_role key. Apenas a anon public key protegida por RLS.
            </span>
          </div>

          <div style={{ display: 'flex', gap: '0.75rem', marginTop: '1rem', flexWrap: 'wrap' }}>
            <button type="submit" className="btn btn-primary" disabled={isSaving}>
              {isSaving ? 'Salvando...' : 'Salvar Credenciais'}
            </button>
            <button
              type="button"
              onClick={handleTestConnection}
              className="btn btn-secondary"
              disabled={isTesting}
            >
              {isTesting ? 'Testando...' : 'Testar Conexão'}
            </button>
          </div>

          {testResult && (
            <div
              className={`alert-banner ${testResult.success ? 'info' : 'danger'}`}
              style={{ marginTop: '1rem' }}
            >
              {testResult.success ? <CheckCircle2 size={16} /> : <AlertCircle size={16} />}
              <span>{testResult.message}</span>
            </div>
          )}
        </form>
      </div>

      {showSqlModal && (
        <div className="modal-overlay" onClick={() => setShowSqlModal(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 640 }}>
            <div className="modal-header">
              <h3 className="modal-title">Script de Migração SQL (PostgreSQL / Supabase)</h3>
            </div>
            <div className="modal-body">
              <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', marginBottom: '0.75rem' }}>
                Copie o script abaixo e execute no <strong>SQL Editor</strong> do seu painel Supabase
                para criar todas as 13 tabelas (incluindo Investimentos), índices e políticas de Row Level Security (RLS):
              </p>
              <pre
                style={{
                  padding: '1rem',
                  backgroundColor: '#050505',
                  borderRadius: 'var(--radius-md)',
                  color: '#4ade80',
                  fontSize: '0.75rem',
                  maxHeight: 260,
                  overflowY: 'auto',
                  fontFamily: 'monospace',
                }}
              >
                {fullSqlSchemaCode}
              </pre>
            </div>
            <div className="modal-footer">
              <button className="btn btn-secondary" onClick={() => setShowSqlModal(false)}>
                Fechar
              </button>
              <button className="btn btn-primary" onClick={handleCopySql}>
                <Copy size={16} />
                <span>{copiedSql ? 'Copiado para Área de Transferência!' : 'Copiar SQL Completo'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
