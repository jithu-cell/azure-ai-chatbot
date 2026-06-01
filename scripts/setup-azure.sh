#!/bin/bash
# ============================================================
# Azure AI ChatBot — Quick Setup Script
# Run: bash scripts/setup-azure.sh
# Prerequisites: az CLI logged in (az login)
# ============================================================

set -e

# ── Variables — EDIT THESE ───────────────────────────────────
RESOURCE_GROUP="openai"
LOCATION="eastasia"
SQL_SERVER="jithu-server"
SQL_DB="jithusql"
SQL_ADMIN="jithu"
SQL_PASSWORD="YOUR_STRONG_PASSWORD_HERE"   # Change this!
STORAGE_ACCOUNT="jithustorageblob"
FUNCTION_APP="jithu-app"
FUNCTION_STORAGE="jithufuncstorage"
KEYVAULT="jithu-keyvault"
TRANSLATOR="jithu-translator"

echo "🚀 Setting up Azure AI ChatBot resources..."

# 1. Resource Group
echo "📦 Creating resource group..."
az group create --name $RESOURCE_GROUP --location $LOCATION

# 2. Storage Account (Frontend)
echo "🗄️  Creating storage account for static website..."
az storage account create \
  --name $STORAGE_ACCOUNT \
  --resource-group $RESOURCE_GROUP \
  --location $LOCATION \
  --sku Standard_GRS \
  --kind StorageV2

az storage blob service-properties update \
  --account-name $STORAGE_ACCOUNT \
  --static-website \
  --index-document index.html

echo "✅ Frontend URL: $(az storage account show --name $STORAGE_ACCOUNT --query 'primaryEndpoints.web' -o tsv)"

# 3. SQL Server + Database
echo "🗃️  Creating Azure SQL..."
az sql server create \
  --name $SQL_SERVER \
  --resource-group $RESOURCE_GROUP \
  --location $LOCATION \
  --admin-user $SQL_ADMIN \
  --admin-password "$SQL_PASSWORD"

az sql db create \
  --resource-group $RESOURCE_GROUP \
  --server $SQL_SERVER \
  --name $SQL_DB \
  --edition GeneralPurpose \
  --family Gen5 \
  --capacity 1 \
  --compute-model Serverless \
  --auto-pause-delay 60

az sql server firewall-rule create \
  --resource-group $RESOURCE_GROUP \
  --server $SQL_SERVER \
  --name AllowAzureServices \
  --start-ip-address 0.0.0.0 \
  --end-ip-address 0.0.0.0

echo "✅ SQL: $SQL_SERVER.database.windows.net / $SQL_DB"

# 4. AI Translator (Free)
echo "🌐 Creating AI Translator..."
az cognitiveservices account create \
  --name $TRANSLATOR \
  --resource-group $RESOURCE_GROUP \
  --kind TextTranslation \
  --sku F0 \
  --location global \
  --yes

TRANSLATOR_KEY=$(az cognitiveservices account keys list \
  --name $TRANSLATOR \
  --resource-group $RESOURCE_GROUP \
  --query 'key1' -o tsv)
echo "✅ Translator key obtained"

# 5. Function App
echo "⚡ Creating Azure Functions..."
az storage account create \
  --name $FUNCTION_STORAGE \
  --resource-group $RESOURCE_GROUP \
  --sku Standard_LRS \
  --location $LOCATION

az functionapp create \
  --resource-group $RESOURCE_GROUP \
  --consumption-plan-location $LOCATION \
  --runtime node \
  --runtime-version 18 \
  --functions-version 4 \
  --name $FUNCTION_APP \
  --storage-account $FUNCTION_STORAGE

az functionapp identity assign \
  --name $FUNCTION_APP \
  --resource-group $RESOURCE_GROUP

IDENTITY_ID=$(az functionapp identity show \
  --name $FUNCTION_APP \
  --resource-group $RESOURCE_GROUP \
  --query principalId -o tsv)

echo "✅ Function App created, identity: $IDENTITY_ID"

# 6. Key Vault
echo "🔐 Creating Key Vault..."
az keyvault create \
  --name $KEYVAULT \
  --resource-group $RESOURCE_GROUP \
  --location $LOCATION \
  --sku standard

VAULT_ID=$(az keyvault show --name $KEYVAULT --query id -o tsv)
az role assignment create \
  --role "Key Vault Secrets User" \
  --assignee $IDENTITY_ID \
  --scope $VAULT_ID

az keyvault secret set --vault-name $KEYVAULT --name "DB-PASSWORD"   --value "$SQL_PASSWORD"
az keyvault secret set --vault-name $KEYVAULT --name "DB-USER"       --value "$SQL_ADMIN"
az keyvault secret set --vault-name $KEYVAULT --name "TRANSLATOR-KEY" --value "$TRANSLATOR_KEY"

echo "✅ Key Vault configured"

# 7. Configure Function App Settings
echo "⚙️  Configuring Function App settings..."
az functionapp config appsettings set \
  --name $FUNCTION_APP \
  --resource-group $RESOURCE_GROUP \
  --settings \
    "DB_USER=@Microsoft.KeyVault(VaultName=$KEYVAULT;SecretName=DB-USER)" \
    "DB_PASSWORD=@Microsoft.KeyVault(VaultName=$KEYVAULT;SecretName=DB-PASSWORD)" \
    "DB_SERVER=$SQL_SERVER.database.windows.net" \
    "DB_NAME=$SQL_DB" \
    "TRANSLATOR_KEY=@Microsoft.KeyVault(VaultName=$KEYVAULT;SecretName=TRANSLATOR-KEY)" \
    "TRANSLATOR_REGION=global" \
    "OPENAI_DEPLOYMENT=chat-model"

echo ""
echo "============================================================"
echo "✅ Core infrastructure ready!"
echo ""
echo "Next steps:"
echo "1. Create Azure OpenAI resource manually in Azure Portal"
echo "   (Region: East US 2, deploy gpt-4o as 'chat-model')"
echo "2. Create Azure Communication Services for email"
echo "3. Create Azure AD App Registration for login"
echo "4. Add OPENAI_API_KEY, OPENAI_ENDPOINT, COMMS_* secrets to Key Vault"
echo "5. Run scripts/sql-migration.sql in Azure Portal Query Editor"
echo "6. Deploy backend: cd backend && func azure functionapp publish $FUNCTION_APP"
echo "7. Update frontend/index.html with your CLIENT_ID and API URLs"
echo "8. Deploy frontend: az storage blob upload ..."
echo "============================================================"
