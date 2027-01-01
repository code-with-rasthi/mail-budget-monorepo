import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { setupApp } from '../src/setup.js';

describe('App (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = setupApp(moduleRef.createNestApplication({ bodyParser: false }));
    await app.init();
  });
  afterAll(() => app.close());

  it('/health reports the database as up (outside /v1)', () =>
    request(app.getHttpServer())
      .get('/health')
      .expect(200)
      .expect({ status: 'ok', database: 'up' }));

  it('uses the standard error shape for unknown routes', () =>
    request(app.getHttpServer())
      .get('/v1/nope')
      .expect(404)
      .expect((res) => expect(res.body).toMatchObject({ code: 'not_found' })));

  it('uses the standard error shape for missing sign-in', () =>
    request(app.getHttpServer())
      .get('/v1/publications')
      .expect(401)
      .expect((res) =>
        expect(res.body).toEqual({
          code: 'unauthorized',
          message: 'Unauthorized',
        }),
      ));
});
