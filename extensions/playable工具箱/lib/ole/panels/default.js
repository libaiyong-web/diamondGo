'use strict';const fs=require('fs'),path=require('path');
exports.template=fs.readFileSync(path.join(__dirname,'view.html'),'utf8');
exports.style=fs.readFileSync(path.join(__dirname,'style.css'),'utf8');exports.$={app:'#app'};
exports.ready=async function(){
 const mount=require('./controller');
 this.__olePanel=mount(this.$.app,(message,arg)=>Editor.Message.request('playable-toolbox',message,arg));
};
exports.close=function(){this.__olePanel?.dispose();this.__olePanel=null;};
