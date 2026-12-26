/**
 * FinanFlow - Sistema de Controle Financeiro Pessoal
 * Componente Principal da Aplicação
 */

import React, { useEffect, useState } from 'react';
import { AppProvider, useApp } from './context/AppContext';
import { Sidebar } from './components/Sidebar';
import { Header } from './components/Header';
import { MobileNav } from './components/MobileNav';
import { DashboardPage } from './pages/DashboardPage';
import { TransactionsPage } from './pages/TransactionsPage';
import { CardsPage } from './pages/CardsPage';
import { InvestmentsPage } from './pages/InvestmentsPage';
import { RecurringPage } from './pages/RecurringPage';
import { BudgetsPage } from './pages/BudgetsPage';
import { CategoriesPage } from './pages/CategoriesPage';
import { SettingsPage } from './pages/SettingsPage';
import { AssistantPage } from './pages/AssistantPage';
import { DatabaseConfigPage } from './pages/DatabaseConfigPage';
import { TransactionModal } from './components/TransactionModal';
import { OnboardingModal } from './components/OnboardingModal';
import { ProfileEditModal } from './components/ProfileEditModal';
import { OfflineIndicator } from './components/OfflineIndicator';
import { AuthPage } from './pages/AuthPage';
import { Transaction } from './domain/types';

const DATABASE_ROUTE_PATH = '/banco-dados';

function isDatabaseRoutePath(pathname: string): boolean {
  return pathname.replace(/\/+$/, '') === DATABASE_ROUTE_PATH;
}

function MainApp() {
  const { user, isOnboarded } = useApp();
  const [activeTab, setActiveTab] = useState<string>(() =>
    typeof window !== 'undefined' && isDatabaseRoutePath(window.location.pathname)
      ? 'database'
      : 'dashboard'
  );

  // Modals state
  const [isTxModalOpen, setIsTxModalOpen] = useState(false);
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);
  const [isProfileEditModalOpen, setIsProfileEditModalOpen] = useState(false);
  const [isOnboardingDismissed, setIsOnboardingDismissed] = useState(false);

  useEffect(() => {
    const handlePopState = () => {
      if (isDatabaseRoutePath(window.location.pathname)) {
        setActiveTab('database');
      } else {
        setActiveTab((prev) => (prev === 'database' ? 'dashboard' : prev));
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const handleNavigateTab = (tab: string) => {
    setActiveTab(tab);
    if (typeof window !== 'undefined' && tab !== 'database' && isDatabaseRoutePath(window.location.pathname)) {
      window.history.pushState({}, '', '/');
    }
  };

  // Allow direct access to /banco-dados via URL even before login, or render AuthPage for standard routes
  if (!user) {
    if (typeof window !== 'undefined' && isDatabaseRoutePath(window.location.pathname)) {
      return (
        <div className="page-body" style={{ minHeight: '100vh', paddingTop: '2.5rem' }}>
          <DatabaseConfigPage
            onBack={() => {
              window.history.pushState({}, '', '/');
              setActiveTab('dashboard');
            }}
          />
        </div>
      );
    }
    return <AuthPage />;
  }

  const handleOpenNewTx = () => {
    setEditingTx(null);
    setIsTxModalOpen(true);
  };

  const handleEditTx = (tx: Transaction) => {
    setEditingTx(tx);
    setIsTxModalOpen(true);
  };

  // Render current tab view
  const renderCurrentPage = () => {
    switch (activeTab) {
      case 'dashboard':
        return <DashboardPage onOpenNewTx={handleOpenNewTx} onNavigateTab={handleNavigateTab} />;
      case 'transactions':
        return <TransactionsPage onOpenNewTx={handleOpenNewTx} onEditTx={handleEditTx} onNavigateTab={handleNavigateTab} />;
      case 'cards':
        return <CardsPage onNavigateTab={handleNavigateTab} />;
      case 'investments':
        return <InvestmentsPage />;
      case 'recurring':
        return <RecurringPage />;
      case 'budgets':
        return <BudgetsPage />;
      case 'categories':
        return <CategoriesPage />;
      case 'assistant':
        return <AssistantPage />;
      case 'settings':
        return <SettingsPage />;
      case 'database':
        return <DatabaseConfigPage onBack={() => handleNavigateTab('dashboard')} />;
      default:
        return <DashboardPage onOpenNewTx={handleOpenNewTx} onNavigateTab={handleNavigateTab} />;
    }
  };

  return (
    <div className="app-container">
      {/* Desktop Sidebar */}
      <Sidebar
        activeTab={activeTab}
        setActiveTab={handleNavigateTab}
        onOpenProfileEdit={() => setIsProfileEditModalOpen(true)}
      />

      {/* Main Content Area */}
      <main className="main-content">
        <Header
          activeTab={activeTab}
          onOpenNewTx={handleOpenNewTx}
          onOpenProfileEdit={() => setIsProfileEditModalOpen(true)}
        />

        <div className="page-body">
          {renderCurrentPage()}
        </div>
      </main>

      {/* Mobile Bottom Thumb Navigation */}
      <MobileNav activeTab={activeTab} setActiveTab={handleNavigateTab} />

      {/* Modals & Dialogs */}
      <TransactionModal
        isOpen={isTxModalOpen}
        onClose={() => {
          setIsTxModalOpen(false);
          setEditingTx(null);
        }}
        transactionToEdit={editingTx}
      />

      {/* Profile & Security Edit Modal */}
      <ProfileEditModal
        isOpen={isProfileEditModalOpen}
        onClose={() => setIsProfileEditModalOpen(false)}
      />

      {/* Onboarding Dialog for First-Time Users */}
      <OnboardingModal
        isOpen={!isOnboarded && !isOnboardingDismissed}
        onClose={() => setIsOnboardingDismissed(true)}
      />

      {/* PWA Offline Banner */}
      <OfflineIndicator />
    </div>
  );
}

export default function App() {
  return (
    <AppProvider>
      <MainApp />
    </AppProvider>
  );
}
