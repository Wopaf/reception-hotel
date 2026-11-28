// Réglages intégrés à l'application.
module.exports = {
  // ID d'application (client) Microsoft Entra, commun à toutes les installations.
  // Il identifie l'application auprès de Microsoft ; ce n'est pas un secret et il ne
  // donne accès à aucune boîte. Laisser vide tant que l'inscription n'est pas faite :
  // l'assistant proposera alors de saisir un ID manuellement.
  MS_CLIENT_ID: '',
  MS_TENANT: 'common',
};
