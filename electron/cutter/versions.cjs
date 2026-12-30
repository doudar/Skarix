// Client identifiers for the inspected engines, used for account requests and
// saved-key provenance. Never select a runtime based on an installer version.
const CLIENT_VERSIONS = Object.freeze({ bifrost36: '10.8.81', bifrost45: '10.16.114' });
function isSupportedApplicationVersion(version) {
  return Object.values(CLIENT_VERSIONS).includes(version);
}
module.exports = { CLIENT_VERSIONS, isSupportedApplicationVersion };
