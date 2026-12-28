'use strict';exports.throwError=true;
exports.onBeforeBuild=async function(){await Editor.Message.request('playable-toolbox','begin-build');};
// Super HTML owns onAfterBuild. Its awaited final-output callback invokes this extension.
// A second after-build rewrite here would race channel generation, so none is registered.
