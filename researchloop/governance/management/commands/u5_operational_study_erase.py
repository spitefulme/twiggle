"""Finite private operator entrypoint; no public transport registration."""
import json
from django.core.management.base import BaseCommand, CommandError
from researchloop.governance import operational


class Command(BaseCommand):
    help = 'Dry-run exact ten-study operational erasure; --apply resumes owner dispatch.'

    def add_arguments(self,parser):
        parser.add_argument('--manifest',required=True)
        parser.add_argument('--reviewed-manifest-sha256',required=True)
        parser.add_argument('--apply',action='store_true',default=False)
        parser.add_argument('--max-owner-steps',type=int,default=40)

    def handle(self,*args,**options):
        try:
            manifest=json.loads(operational.private_bytes(options['manifest']))
            result=operational.run(manifest,options['reviewed_manifest_sha256'],
                apply=options['apply'],max_steps=options['max_owner_steps'])
        except Exception:
            # No manifests, credentials, capability values or participant data
            # are interpolated into errors/traceback on this private boundary.
            raise CommandError('Operational erasure refused; no completion claimed') from None
        self.stdout.write(json.dumps(result,sort_keys=True))
        if not result.get('dryRun') and not result.get('complete'):
            raise CommandError('Owner acknowledgements pending; resume exact manifest')
