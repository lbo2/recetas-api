import { Logger, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import mongoose from 'mongoose';
import type { Connection } from 'mongoose';
import { AppConfigService } from '../config/app-config.service.js';
import { transformIdPlugin } from './plugins/transform-id.plugin.js';

mongoose.plugin(transformIdPlugin);

@Module({
  imports: [
    MongooseModule.forRootAsync({
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => ({
        uri: config.mongodbUri,
        autoIndex: config.mongodbAutoIndex,
        serverSelectionTimeoutMS: 8000,
        connectionFactory: (connection: Connection): Connection => {
          const logger = new Logger('MongoDB');

          connection.on('connected', () => logger.log(`Conectado a ${connection.name}`));
          connection.on('disconnected', () => logger.warn('Conexion perdida'));
          connection.on('error', (error: Error) => logger.error(error.message));
          return connection;
        },
      }),
    }),
  ],
})
export class DatabaseModule {}
