# FinanFlow

Sistema de controle financeiro pessoal para web, PWA e Android. A versão Android empacota o mesmo frontend React/Vite com Capacitor; telas e fluxos não são reimplementados em uma segunda aplicação.

## Executar na web

```bash
pnpm install
pnpm dev
```

Para build web: `pnpm build`. Para o modo de desenvolvimento full-stack, use `pnpm dev`.

## Gerar o APK Android

O build Android exige Node.js 22, pnpm 11.25.0, JDK 21 e Android SDK com as ferramentas de linha de comando. No computador com Android Studio/SDK instalado:

```bash
pnpm install
pnpm build
pnpm exec cap sync android
pnpm exec cap open android
```

No Android Studio, selecione **Build > Build Bundle(s) / APK(s) > Build APK(s)**. O APK de depuração ficará em `android/app/build/outputs/apk/debug/app-debug.apk`. Alternativamente, com o Android SDK e JDK configurados, execute `cd android && ./gradlew assembleDebug`.

### Build automático pelo GitHub Actions

O workflow **Android APK** gera um APK de depuração em cada atualização relevante de `main` e pode ser executado manualmente pela aba **Actions**. Baixe o artefato `finanflow-android-debug` na execução concluída (disponível por 14 dias).

Para incluir a configuração Supabase no build, crie os segredos de repositório `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` em **Settings > Secrets and variables > Actions**. A chave anon é pública por natureza e continuará protegida pelas políticas RLS do Supabase; nunca use uma chave `service_role` no aplicativo. Sem esses segredos, o APK compila, mas login e sincronização em nuvem não estarão configurados até o Supabase ser informado no app.

## Dados e funcionalidades

O app Android utiliza o mesmo código de telas, cálculos, autenticação Supabase e sincronização de dados do sistema web. Dados locais ficam no armazenamento do WebView do aplicativo; para compartilhar dados entre dispositivos, configure o mesmo projeto Supabase e políticas/tabelas necessários. A conexão à internet é necessária para autenticação e sincronização na nuvem. O modo PWA continua disponível separadamente.

O Android empacota o frontend web. Endpoints Express locais (`/api/*`) não são iniciados dentro do APK; funções que dependam desses endpoints precisam de uma instância web/API hospedada. Não coloque credenciais privadas no bundle do app.

## Capacitor

- Configuração: `capacitor.config.ts`
- Projeto nativo: `android/`
- Build web: `dist/`
- Package Android: `app.finanflow.mobile`
