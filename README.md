# Azure AI ChatBot 🤖

A production-grade AI-powered chatbot built on Microsoft Azure — integrating 12 Azure services including GPT-4o, multi-language translation, PDF comprehension, and secure user authentication.

**Developer:** Jithu Saji  
**Platform:** Microsoft Azure (Azure for Students)  
**Stack:** Node.js 18 · Azure Functions · Azure OpenAI GPT-4o  
**Live URL:** https://jithustorageblob.z7.web.core.windows.net/

---

## 📋 Project Overview

This chatbot demonstrates cloud-native application development using 12 Azure services:

| # | Service | Purpose |
|---|---------|---------|
| 1 | Azure Blob Storage | Frontend static website hosting |
| 2 | Azure SQL Database | Chat history & PDF content storage |
| 3 | Azure OpenAI (GPT-4o) | AI inference engine |
| 4 | Azure Functions | Serverless backend API |
| 5 | Azure Active Directory | OAuth 2.0 user authentication |
| 6 | Azure Communication Services | Email notifications |
| 7 | Azure Application Insights | Telemetry & monitoring |
| 8 | Azure Monitor Workbooks | Visual analytics |
| 9 | Azure Dashboard + Grafana | Operational dashboard |
| 10 | Azure Key Vault | Secrets management |
| 11 | Azure API Management | API gateway & rate limiting |
| 12 | Azure AI Translator | Multi-language support (20+ languages) |

---

## 📁 Repository Structure

```
azure-ai-chatbot/
├── frontend/
│   └── index.html              # Single-page application (hosted on Blob Storage)
│
├── backend/                    # Azure Functions app
│   ├── chatbot-api/
│   │   ├── function.json       # HTTP trigger config (GET + POST)
│   │   └── index.js            # Chat logic: auth, translation, OpenAI, SQL
│   ├── upload-pdf/
│   │   ├── function.json       # HTTP trigger config (POST)
│   │   └── index.js            # PDF parse, SQL save, email notification
│   ├── host.json               # Functions runtime config
│   ├── package.json            # Node.js dependencies
│   ├── local.settings.json     # Local dev env vars (NOT committed)
│   └── .funcignore             # Files excluded from deployment
│
├── scripts/
│   └── sql-migration.sql       # Azure SQL schema setup script
│
├── docs/
│   └── Azure_AI_ChatBot_Documentation.pdf
│
├── .github/
│   └── workflows/
│       └── deploy.yml          # CI/CD: GitHub Actions → Azure
│
├── .gitignore
└── README.md
```

---

## 🚀 Deployment Guide

### Prerequisites
- Azure for Students account (or any Azure subscription)
- Azure CLI installed (`az login`)
- Node.js 18+ installed
- Azure Functions Core Tools v4 (`npm install -g azure-functions-core-tools@4`)

---

### Step 1 — Azure Resource Setup

#### 1a. Create Resource Group
```bash
az group create --name openai --location eastasia
```

#### 1b. Azure SQL Database
```bash
# Create SQL Server
az sql server create \
  --name jithu-server \
  --resource-group openai \
  --location eastasia \
  --admin-user jithu \
  --admin-password YOUR_PASSWORD

# Create Database (Serverless Gen5 — auto-pauses to save cost)
az sql db create \
  --resource-group openai \
  --server jithu-server \
  --name jithusql \
  --edition GeneralPurpose \
  --family Gen5 \
  --capacity 1 \
  --compute-model Serverless \
  --auto-pause-delay 60

# Allow Azure services through firewall
az sql server firewall-rule create \
  --resource-group openai \
  --server jithu-server \
  --name AllowAzureServices \
  --start-ip-address 0.0.0.0 \
  --end-ip-address 0.0.0.0
```

**Run SQL Migration:** Go to Azure Portal → jithusql → Query Editor → paste contents of `scripts/sql-migration.sql` → Run.

#### 1c. Azure Blob Storage (Static Website)
```bash
az storage account create \
  --name jithustorageblob \
  --resource-group openai \
  --location eastasia \
  --sku Standard_GRS \
  --kind StorageV2

# Enable static website
az storage blob service-properties update \
  --account-name jithustorageblob \
  --static-website \
  --index-document index.html
```

#### 1d. Azure OpenAI
1. Azure Portal → Create → Azure OpenAI
2. Name: `jithu-ai`, Region: East US 2, Pricing: Standard S0
3. After creation → Go to Azure AI Foundry → Deploy model → gpt-4o → Name: `chat-model`

#### 1e. Azure AI Translator
```bash
az cognitiveservices account create \
  --name jithu-translator \
  --resource-group openai \
  --kind TextTranslation \
  --sku F0 \
  --location global
```

#### 1f. Azure Functions App
```bash
# Create storage for Functions
az storage account create \
  --name jithufuncstorage \
  --resource-group openai \
  --sku Standard_LRS

# Create Function App (Node.js 18)
az functionapp create \
  --resource-group openai \
  --consumption-plan-location eastasia \
  --runtime node \
  --runtime-version 18 \
  --functions-version 4 \
  --name jithu-app \
  --storage-account jithufuncstorage

# Enable Managed Identity
az functionapp identity assign \
  --name jithu-app \
  --resource-group openai
```

#### 1g. Azure Key Vault
```bash
az keyvault create \
  --name jithu-keyvault \
  --resource-group openai \
  --location eastasia \
  --sku standard

# Get Function App's managed identity object ID
IDENTITY=$(az functionapp identity show \
  --name jithu-app \
  --resource-group openai \
  --query principalId -o tsv)

# Grant Key Vault Secrets User role to Function App
az role assignment create \
  --role "Key Vault Secrets User" \
  --assignee $IDENTITY \
  --scope $(az keyvault show --name jithu-keyvault --query id -o tsv)

# Store secrets
az keyvault secret set --vault-name jithu-keyvault --name "DB-PASSWORD"              --value "YOUR_DB_PASSWORD"
az keyvault secret set --vault-name jithu-keyvault --name "DB-USER"                  --value "jithu"
az keyvault secret set --vault-name jithu-keyvault --name "OPENAI-API-KEY"           --value "YOUR_OPENAI_KEY"
az keyvault secret set --vault-name jithu-keyvault --name "OPENAI-ENDPOINT"          --value "https://jithu-ai.openai.azure.com/"
az keyvault secret set --vault-name jithu-keyvault --name "TRANSLATOR-KEY"           --value "YOUR_TRANSLATOR_KEY"
az keyvault secret set --vault-name jithu-keyvault --name "COMMS-CONNECTION-STRING"  --value "YOUR_COMMS_CONNECTION_STRING"
```

#### 1h. Configure Function App Environment Variables
In Azure Portal → jithu-app → Configuration → Application Settings, add:

```
DB_USER          = @Microsoft.KeyVault(VaultName=jithu-keyvault;SecretName=DB-USER)
DB_PASSWORD      = @Microsoft.KeyVault(VaultName=jithu-keyvault;SecretName=DB-PASSWORD)
DB_SERVER        = jithu-server.database.windows.net
DB_NAME          = jithusql
OPENAI_API_KEY   = @Microsoft.KeyVault(VaultName=jithu-keyvault;SecretName=OPENAI-API-KEY)
OPENAI_ENDPOINT  = @Microsoft.KeyVault(VaultName=jithu-keyvault;SecretName=OPENAI-ENDPOINT)
OPENAI_DEPLOYMENT = chat-model
TRANSLATOR_KEY   = @Microsoft.KeyVault(VaultName=jithu-keyvault;SecretName=TRANSLATOR-KEY)
TRANSLATOR_REGION = global
COMMS_CONNECTION_STRING = @Microsoft.KeyVault(VaultName=jithu-keyvault;SecretName=COMMS-CONNECTION-STRING)
COMMS_SENDER     = DoNotReply@YOUR_DOMAIN.azurecomm.net
FRONTEND_URL     = https://jithustorageblob.z7.web.core.windows.net/
```

#### 1i. Azure Active Directory App Registration
1. Azure Portal → Azure Active Directory → App registrations → New registration
2. Name: `chatbot-login-app`
3. Supported account types: **Any Microsoft account (multitenant + personal)**
4. Redirect URI: SPA → `https://jithustorageblob.z7.web.core.windows.net/`
5. Copy the **Application (client) ID**
6. Update `CLIENT_ID` in `frontend/index.html` (search for `YOUR_CLIENT_ID`)

#### 1j. Azure Communication Services (Email)
1. Azure Portal → Create → Communication Services → Name: `ithu-comms`
2. In the resource → Email → Domains → Add Azure subdomain
3. Connect the provisioned domain
4. Note the connection string and sender address

#### 1k. Azure API Management
1. Azure Portal → Create → API Management
2. Name: `chatbotjithu`, Pricing: Consumption
3. Create API → HTTP → Backend URL: `https://jithu-app.azurewebsites.net/api`
4. Add CORS policy, rate limiting (20 req/min), subscription key

#### 1l. Application Insights
```bash
az monitor app-insights component create \
  --app jithu-app \
  --resource-group openai \
  --location eastasia

# Link to Function App
az functionapp config appsettings set \
  --name jithu-app \
  --resource-group openai \
  --settings APPLICATIONINSIGHTS_CONNECTION_STRING="YOUR_CONN_STRING"
```

---

### Step 2 — Configure Frontend

Open `frontend/index.html` and update these values near the top of the `<script>` section:

```javascript
// Update with your Function App URL or API Management gateway URL
var API        = "https://jithu-app.azurewebsites.net/api/chat?code=YOUR_FUNCTION_KEY";
var UPLOAD_API = "https://jithu-app.azurewebsites.net/api/upload-pdf";

// Azure AD App Registration Client ID
var CLIENT_ID  = "YOUR_CLIENT_ID_HERE";
```

---

### Step 3 — Deploy Backend

```bash
cd backend
npm install
func azure functionapp publish jithu-app
```

---

### Step 4 — Deploy Frontend

```bash
az storage blob upload \
  --account-name jithustorageblob \
  --container-name '$web' \
  --name index.html \
  --file frontend/index.html \
  --content-type text/html \
  --auth-mode login
```

---

### Step 5 — CI/CD (GitHub Actions)

1. In Azure Portal, create a service principal:
```bash
az ad sp create-for-rbac \
  --name "github-chatbot-deploy" \
  --role contributor \
  --scopes /subscriptions/YOUR_SUB_ID/resourceGroups/openai \
  --json-auth
```

2. Copy the JSON output → GitHub repo → Settings → Secrets → New secret → `AZURE_CREDENTIALS`

3. Push to `main` branch — the workflow automatically deploys backend and frontend.

---

## 💻 Local Development

```bash
# Clone
git clone https://github.com/YOUR_USERNAME/azure-ai-chatbot.git
cd azure-ai-chatbot/backend

# Install dependencies
npm install

# Copy and fill in secrets
cp local.settings.json.example local.settings.json
# Edit local.settings.json with your actual keys

# Start local Functions emulator
func start

# Open frontend
open ../frontend/index.html
```

Update the API URLs in `index.html` to point to `http://localhost:7071/api/` for local dev.

---

## 🔒 Security Notes

- **Never commit `local.settings.json`** — it's in `.gitignore`
- All secrets are stored in **Azure Key Vault** and accessed via Managed Identity
- SQL queries use **parameterised inputs** (no string concatenation)
- All traffic is **HTTPS only** (TLS 1.2+)
- PDF validation checks for `%PDF` magic bytes before parsing
- CORS is enforced at both Function level and API Management

---

## 💰 Monthly Cost Estimate

| Service | Cost |
|---------|------|
| Azure Blob Storage | ~$0.10 |
| Azure SQL Database (Serverless, auto-pause) | ~$2.00 |
| Azure OpenAI GPT-4o | ~$3–$8 |
| Azure Functions (Consumption) | ~$0.00 |
| Azure AI Translator (Free F0) | $0.00 |
| All other services | ~$0.03 |
| **Total** | **~$5–$15/month** |

---

## 📄 License

MIT License — feel free to fork and modify for your own projects.
