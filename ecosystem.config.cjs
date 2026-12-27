module.exports = {
  apps: [
    {
      name: 'recetas-api',
      script: 'dist/main.js',
      cwd: '/home/jose/desarrollos/recetas-api',
      interpreter: process.env.NODE_BIN, // lo define el workflow
      env: { NODE_ENV: 'production' },
    },
  ],
};